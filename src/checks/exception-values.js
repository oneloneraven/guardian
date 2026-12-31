/**
 * What an exception's value names, for each kind of check that can allow one named thing. Every other kind answers a
 * single question, so an exception can only turn it off.
 * @type {Record<string, string>}
 */
const NAMED_BY_KIND = {
  "collaborators-owners-only": "Person or team",
  "deploy-keys-none": "Deploy key",
  "environments-match": "Environment",
  "org-apps": "App",
  "org-members": "Member",
  "org-secrets-known": "Secret",
  "org-webhooks-none": "Webhook's host",
  "secrets-known": "Secret",
  "webhooks-none": "Webhook's host",
};

/**
 * What an exception's value names for each check, by the check's id, or null when the standard can't be read. A check
 * that's missing can't use a value.
 * @param {Awaited<ReturnType<typeof import("../standard/pin.js").loadStandard>>} loaded
 * @returns {Record<string, string> | null}
 */
export function exceptionValues(loaded) {
  if (!("standard" in loaded)) return null;
  return Object.fromEntries(
    /** @type {{ id: string, group: string, kind: string }[]} */ (loaded.standard.checks ?? [])
      .filter(check => check.group === "security" && Object.hasOwn(NAMED_BY_KIND, check.kind))
      .map(check => [check.id, NAMED_BY_KIND[check.kind]]),
  );
}
