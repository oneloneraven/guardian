/** @type {import("../../src/ui/api.js").Settings} */
export const SETTINGS = {
  standard: { version: "v1.18.0" },
  owners: [],
  apps: ["engage"],
  alerts: { enabled: false },
  mintChecksAlerting: { enabled: false },
  links: { engage: null },
  repositories: [{ name: "engage", expectedVisibility: "public", acceptedRecordSha: null }],
  exceptions: [],
  tokens: [],
  audit: [],
};

/** @param {string} target @param {string} check @param {string} reason */
const failing = (target, check, reason) => ({
  target,
  check,
  title: check,
  status: /** @type {const} */ ("fail"),
  reason,
  link: null,
  checkedAt: "2026-12-30T10:00:00.000Z",
});

export const RESULTS = [
  failing("engage", "deploy-keys", "Deploy key added"),
  failing("engage", "record-accepted", "Not accepted yet"),
  failing("organisation", "org-apps", "App `new-app` is installed; App `other-app` is installed"),
];
