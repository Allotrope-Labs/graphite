const LIFETIME_MS = 2000;
const DRIFT_PX = 4;
const SVG_NS = "http://www.w3.org/2000/svg";

const SOUNDS = [
  "Purr...", "Meow!", "Mrrp", "Mew", "Chirp", "Chirrup", "Kek-kek-kek", "Ek-ek-ek",
  "Miaow", "Prrrr", "Mraow", "ニャー", "Miaou", "Brrp!", "Mrrrow?", "Meep!",
  "Prrt-prrt", "Mlem", "Mew-mew!", "Chrrrup!", "Mrrr...", "Nyaa!", "Mrrph?", "Prrrow!"
];
const MESSAGES = [
  "Wait, what did the prof say?", "Hang in there! Haha!", "I believe in you!",
  "I wonder what's for lunch.", "Is this on the test?", "I saved you a seat.",
  "That dot moved. I saw it.", "You write. I'll guard the pen.", "Did you get that last bit?",
  "I left a paw print on page two.", "You've got this, human!", "Time to stretch your paws!",
  "I was taking notes in my sleep.", "Can I nap in the margin?", "Draw me a fish?", "Nice handwriting!"
];

function pickNotiText(random = Math.random) {
  const pool = random() < .05 ? MESSAGES : SOUNDS;
  return pool[Math.floor(random() * pool.length)];
}

// Start at the chosen slot, even when the pointer was released beyond the ring.
function showNoti(menu, origin, angle) {
  const { doc, win, layer } = menu;
  const bubble = doc.createElement("div");
  bubble.className = "graphite-noti-bubble";
  bubble.setAttribute("lang", "en");
  bubble.style.setProperty("--noti-lifetime", `${LIFETIME_MS}ms`);
  const cloud = doc.createElementNS(SVG_NS, "svg");
  cloud.setAttribute("class", "graphite-noti-cloud");
  cloud.setAttribute("viewBox", "0 0 160 86");
  cloud.setAttribute("preserveAspectRatio", "none");
  const outline = doc.createElementNS(SVG_NS, "path");
  outline.setAttribute("d", "M15 31 C9 14 30 5 43 14 C49 0 72 -2 81 10 C93 -2 116 3 119 16 " +
    "C135 7 153 19 147 33 C164 36 163 58 147 61 C149 76 127 83 116 73 " +
    "C108 87 87 87 79 77 C67 88 47 86 42 73 C26 82 7 72 13 58 C-3 55 -2 35 15 31Z");
  cloud.appendChild(outline);
  bubble.appendChild(cloud);
  const caption = doc.createElement("span");
  caption.textContent = pickNotiText();
  bubble.appendChild(caption);
  layer.appendChild(bubble);

  const heading = (angle + Math.random() * 30 - 15) * Math.PI / 180;
  const distance = 136 + Math.random() * 40;
  const dx = Math.cos(heading), dy = Math.sin(heading);
  // Leave room for the slower drift that continues through the fade.
  const driftX = dx * DRIFT_PX, driftY = dy * DRIFT_PX;
  const fit = (value, size, extent, drift = 0) => {
    const inset = extent / 2 + 12;
    const min = inset - Math.min(0, drift), max = size - inset - Math.max(0, drift);
    return min > max ? (size - drift) / 2 : Math.max(min, Math.min(max, value));
  };
  const width = bubble.offsetWidth, height = bubble.offsetHeight;
  const x = fit(origin.x + dx * distance, win.innerWidth, width, driftX);
  const y = fit(origin.y + dy * distance, win.innerHeight, height, driftY);
  bubble.style.left = `${x}px`;
  bubble.style.top = `${y}px`;
  // At an edge the cloud can unfold faster than it travels away from the slot.
  const startX = fit(origin.x, win.innerWidth, width * .85);
  const startY = fit(origin.y, win.innerHeight, height * .85);
  bubble.style.setProperty("--noti-from-x", `${startX - x}px`);
  bubble.style.setProperty("--noti-from-y", `${startY - y}px`);
  bubble.style.setProperty("--noti-drift-x", `${driftX}px`);
  bubble.style.setProperty("--noti-drift-y", `${driftY}px`);

  const dismiss = () => {
    win.clearTimeout(timer);
    bubble.remove();
    menu.dismissNoti = null;
  };
  const timer = win.setTimeout(dismiss, LIFETIME_MS);
  return dismiss;
}

module.exports = { pickNotiText, showNoti };
