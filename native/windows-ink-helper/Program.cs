using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Windows.Foundation;
using Windows.UI.Input.Inking;

namespace WindowsInkHelper
{
    internal static class Program
    {
        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer
        {
            MaxJsonLength = int.MaxValue
        };

        private static async Task<int> Main()
        {
            Console.InputEncoding = Encoding.UTF8;
            Console.OutputEncoding = Encoding.UTF8;

            try
            {
                string input = Console.In.ReadToEnd();
                if (string.IsNullOrWhiteSpace(input))
                {
                    WriteError("empty_request", "No JSON request was provided.");
                    return 1;
                }

                var payload = Serializer.Deserialize<Dictionary<string, object>>(input);
                if (payload == null)
                {
                    WriteError("invalid_request", "Request must be a JSON object.");
                    return 1;
                }

                var recognizers = new InkRecognizerContainer().GetRecognizers();
                string defaultLanguage = ReadString(payload, "language", "ru");
                var lines = ReadObjectArray(payload, "lines");
                var outputLines = new List<Dictionary<string, object>>();

                foreach (var line in lines)
                {
                    string id = ReadString(line, "id", Guid.NewGuid().ToString("N"));
                    string language = ReadString(line, "language", defaultLanguage);
                    var result = new Dictionary<string, object>
                    {
                        ["id"] = id,
                        ["language"] = language
                    };

                    try
                    {
                        var strokes = ReadStrokes(line);
                        if (strokes.Count == 0)
                        {
                            result["text"] = string.Empty;
                            result["candidates"] = new string[0];
                            result["error"] = "empty_line";
                            outputLines.Add(result);
                            continue;
                        }

                        InkRecognizer recognizer = FindRecognizer(recognizers, language);
                        if (recognizer == null)
                        {
                            result["text"] = string.Empty;
                            result["candidates"] = new string[0];
                            result["error"] = "recognizer_not_found";
                            outputLines.Add(result);
                            continue;
                        }

                        var candidates = await RecognizeLineAsync(strokes, recognizer);
                        result["text"] = candidates.Count > 0 ? candidates[0] : string.Empty;
                        result["candidates"] = candidates;
                        outputLines.Add(result);
                    }
                    catch (Exception lineError)
                    {
                        result["text"] = string.Empty;
                        result["candidates"] = new string[0];
                        result["error"] = lineError.Message;
                        outputLines.Add(result);
                    }
                }

                WriteJson(new Dictionary<string, object>
                {
                    ["ok"] = true,
                    ["lines"] = outputLines,
                    ["availableRecognizers"] = recognizers.Select((item) => item.Name).ToArray()
                });
                return 0;
            }
            catch (Exception error)
            {
                WriteError("helper_error", error.ToString());
                return 1;
            }
        }

        private static async Task<List<string>> RecognizeLineAsync(
            List<List<Point>> strokes,
            InkRecognizer recognizer)
        {
            var normalized = NormalizeStrokes(strokes);
            var builder = new InkStrokeBuilder();
            var container = new InkStrokeContainer();

            foreach (var points in normalized)
            {
                if (points.Count == 0)
                {
                    continue;
                }
                InkStroke stroke = points.Count == 1
                    ? builder.CreateStroke(new[] { points[0], points[0] })
                    : builder.CreateStroke(points);
                container.AddStroke(stroke);
            }

            var recognizerContainer = new InkRecognizerContainer();
            recognizerContainer.SetDefaultRecognizer(recognizer);
            var results = await recognizerContainer
                .RecognizeAsync(container, InkRecognitionTarget.All)
                .AsTask();

            var perWord = new List<List<string>>();
            foreach (var result in results)
            {
                var candidates = result.GetTextCandidates()
                    .Where((candidate) => !string.IsNullOrWhiteSpace(candidate))
                    .Select((candidate) => candidate.Trim())
                    .ToList();
                if (candidates.Count > 0)
                {
                    perWord.Add(candidates);
                }
            }

            if (perWord.Count == 0)
            {
                return new List<string>();
            }

            int maxCandidates = perWord.Max((list) => list.Count);
            var combined = new List<string>();
            for (int index = 0; index < maxCandidates; index += 1)
            {
                var words = new List<string>();
                foreach (var list in perWord)
                {
                    words.Add(list[Math.Min(index, list.Count - 1)]);
                }
                combined.Add(string.Join(" ", words));
            }

            return combined
                .Distinct(StringComparer.Ordinal)
                .ToList();
        }

        private static List<List<Point>> NormalizeStrokes(List<List<Point>> strokes)
        {
            double minX = double.MaxValue;
            double minY = double.MaxValue;
            double maxX = double.MinValue;
            double maxY = double.MinValue;

            foreach (var stroke in strokes)
            {
                foreach (var point in stroke)
                {
                    minX = Math.Min(minX, point.X);
                    minY = Math.Min(minY, point.Y);
                    maxX = Math.Max(maxX, point.X);
                    maxY = Math.Max(maxY, point.Y);
                }
            }

            if (IsNotFinite(minX) || IsNotFinite(minY))
            {
                return strokes;
            }

            double height = Math.Max(1.0, maxY - minY);
            double scale = Math.Max(0.1, Math.Min(8.0, 200.0 / Math.Max(height, 1.0)));
            double offsetX = 40.0 - minX * scale;
            double offsetY = 40.0 - minY * scale;

            var normalized = new List<List<Point>>();
            foreach (var stroke in strokes)
            {
                var points = new List<Point>();
                foreach (var point in stroke)
                {
                    points.Add(new Point(
                        (point.X * scale) + offsetX,
                        (point.Y * scale) + offsetY));
                }
                normalized.Add(points);
            }
            return normalized;
        }

        private static InkRecognizer FindRecognizer(
            IReadOnlyList<InkRecognizer> recognizers,
            string language)
        {
            string normalized = (language ?? "ru").Trim().ToLowerInvariant();
            if (normalized.StartsWith("ru", StringComparison.Ordinal))
            {
                return recognizers.FirstOrDefault((item) =>
                    item.Name.IndexOf("рус", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    item.Name.IndexOf("russian", StringComparison.OrdinalIgnoreCase) >= 0);
            }

            if (normalized.StartsWith("en", StringComparison.Ordinal))
            {
                return recognizers.FirstOrDefault((item) =>
                           item.Name.IndexOf("English (US)", StringComparison.OrdinalIgnoreCase) >= 0) ??
                       recognizers.FirstOrDefault((item) =>
                           item.Name.IndexOf("English", StringComparison.OrdinalIgnoreCase) >= 0);
            }

            return recognizers.FirstOrDefault();
        }

        private static List<List<Point>> ReadStrokes(Dictionary<string, object> line)
        {
            var output = new List<List<Point>>();
            var strokes = ReadObjectArray(line, "strokes");
            foreach (var strokeValue in strokes)
            {
                var points = ReadArray(strokeValue, "points");
                var stroke = new List<Point>();
                foreach (var pointValue in points)
                {
                    var point = pointValue as object[];
                    if (point == null)
                    {
                        var pointList = pointValue as System.Collections.ArrayList;
                        point = pointList == null ? null : pointList.Cast<object>().ToArray();
                    }
                    if (point == null || point.Length < 2)
                    {
                        continue;
                    }
                    double x = ToDouble(point[0]);
                    double y = ToDouble(point[1]);
                    if (!IsNotFinite(x) && !IsNotFinite(y))
                    {
                        stroke.Add(new Point(x, y));
                    }
                }
                if (stroke.Count > 0)
                {
                    output.Add(stroke);
                }
            }
            return output;
        }

        private static List<Dictionary<string, object>> ReadObjectArray(
            Dictionary<string, object> parent,
            string key)
        {
            return ReadArray(parent, key)
                .OfType<Dictionary<string, object>>()
                .ToList();
        }

        private static List<object> ReadArray(
            Dictionary<string, object> parent,
            string key)
        {
            if (parent == null || !parent.TryGetValue(key, out object raw) || raw == null)
            {
                return new List<object>();
            }

            var arrayList = raw as System.Collections.ArrayList;
            if (arrayList != null)
            {
                return arrayList.Cast<object>().ToList();
            }

            var array = raw as object[];
            return array == null ? new List<object>() : array.ToList();
        }

        private static string ReadString(
            Dictionary<string, object> parent,
            string key,
            string fallback)
        {
            if (parent != null && parent.TryGetValue(key, out object raw) && raw != null)
            {
                string value = Convert.ToString(raw, CultureInfo.InvariantCulture);
                if (!string.IsNullOrWhiteSpace(value))
                {
                    return value;
                }
            }
            return fallback;
        }

        private static double ToDouble(object value)
        {
            try
            {
                return Convert.ToDouble(value, CultureInfo.InvariantCulture);
            }
            catch
            {
                return double.NaN;
            }
        }

        private static bool IsNotFinite(double value)
        {
            return double.IsNaN(value) || double.IsInfinity(value);
        }

        private static void WriteError(string code, string message)
        {
            WriteJson(new Dictionary<string, object>
            {
                ["ok"] = false,
                ["error"] = code,
                ["message"] = message
            });
        }

        private static void WriteJson(Dictionary<string, object> value)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(Serializer.Serialize(value));
            using (var stdout = Console.OpenStandardOutput())
            {
                stdout.Write(bytes, 0, bytes.Length);
                stdout.Flush();
            }
        }
    }
}

