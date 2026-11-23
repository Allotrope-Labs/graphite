// Adapted from the user's Notes.svg; 48-unit outline reduced from 3 to 2.25.
const NOTES_PATH = 'M19.112 7.5H36.5a4 4 0 0 1 4 4v14.032 M22.745 40.5H11.5a4 4 0 0 1-4-4v-25a4 4 0 0 1 4-4h.904 M13.5 17.5h21 M13.5 24.5h11.223 M13.5 31.501h7.457 M39.85 34.541l5.1 5.2a3.536 3.536 0 0 1-5 5l-10.7-10.8-.4-.6-1.3-5.1a.8.8 0 0 1 1-1l5.1 1.3.6.4 2.3 2.3 M43.05 37.741l-5 5';
const NOTES_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48"><path d="${NOTES_PATH}" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
module.exports = { NOTES_PATH, NOTES_SVG };
