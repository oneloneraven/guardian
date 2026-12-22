const SYMBOLS = `
  <symbol id="mark-e" viewBox="0 0 64 64">
    <defs>
    <linearGradient id="fire-e" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#ff3d1f"/>
    <stop offset="0.55" stop-color="#ff8a1a"/>
    <stop offset="1" stop-color="#ffd23f"/>
    </linearGradient>
    </defs>
    <rect width="64" height="64" rx="14" fill="url(#fire-e)"/>
    <path fill="#1a1206" d="M 21.744024,47.18 V 16.82 h 7.452 v 30.36 z m 5.566,0 v -6.21 h 16.146 v 6.21 z m 0,-12.512 v -5.566 h 14.03 v 5.566 z m 0,-11.638 v -6.21 h 16.146 v 6.21 z"/>
  </symbol>
  <symbol id="mark-g" viewBox="0 0 64 64">
    <defs>
    <linearGradient id="fire-g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#ff3d1f"/>
    <stop offset="0.55" stop-color="#ff8a1a"/>
    <stop offset="1" stop-color="#ffd23f"/>
    </linearGradient>
    </defs>
    <rect width="64" height="64" rx="14" fill="url(#fire-g)"/>
    <path fill="#1a1206" d="m 30.98804,47.824 q -3.956,0 -6.808,-1.978 -2.806,-1.978 -4.324,-5.474 -1.472,-3.542 -1.472,-8.142 0,-3.404 0.828,-6.302 0.874,-2.944 2.668,-5.106 1.794,-2.208 4.554,-3.404 2.76,-1.242 6.578,-1.242 3.22,0 5.52,0.874 2.346,0.874 3.818,2.438 1.472,1.564 2.07,3.634 0.598,2.024 0.368,4.37 l -6.946,0.828 q 0.092,-2.07 -0.506,-3.358 -0.598,-1.334 -1.794,-1.978 -1.15,-0.644 -2.806,-0.644 -1.978,0 -3.45,1.058 -1.472,1.058 -2.3,3.174 -0.782,2.116 -0.782,5.29 0,2.346 0.46,4.232 0.46,1.84 1.38,3.128 0.92,1.242 2.254,1.932 1.38,0.644 3.128,0.644 1.748,0 2.99,-0.598 1.242,-0.644 1.886,-1.702 0.69,-1.104 0.69,-2.53 h -4.784 v -5.244 h 11.408 v 5.704 9.752 h -5.106 v -8.188 h -0.414 q -0.23,2.852 -1.38,4.83 -1.104,1.978 -3.082,2.99 -1.932,1.012 -4.646,1.012 z"/>
  </symbol>
`;

/** @returns {SVGSVGElement} */
export function markSprite() {
  const template = document.createElement("template");
  template.innerHTML = `<svg class="mark-sprite" width="0" height="0" aria-hidden="true" focusable="false">${SYMBOLS}</svg>`;
  return /** @type {SVGSVGElement} */ (template.content.firstElementChild);
}
