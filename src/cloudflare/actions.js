import { actorOf } from "./audit.js";

/**
 * @typedef {import("./audit.js").AuditEntry} AuditEntry
 * @typedef {{ tokenId: string, name: string, purpose: string, repository: string | null, changesDns?: boolean, mint?: { repo: string, environment: string } }} KnownToken
 * @typedef {{ level: "alert" | "info" | "record", text: string }} Classification
 * @typedef {{ entry: AuditEntry, actor: string, token: KnownToken | undefined, key: string }} Context
 * @typedef {{ name: string, matches: (key: string) => boolean, decide: (context: Context) => Classification }} Row
 */

const CORAXIA_REPOSITORY = "oneloneraven/coraxia";

/** @param {string} value */
const squash = value => value.toLowerCase().replaceAll(/[^a-z0-9]/g, "");

/** @param {string} actionType */
const past = actionType =>
  ({ create: "created", update: "changed", delete: "deleted" })[actionType.toLowerCase()] ?? `${actionType} on`;

/** @param {string} actionType */
const base = actionType =>
  ({ create: "create", update: "change", delete: "delete" })[actionType.toLowerCase()] ?? actionType;

/** @param {string} value */
const code = value => `\`${value}\``;

/** @param {Context} context @param {string} what */
function alert({ entry, actor }, what) {
  const failed = entry.actionResult.toLowerCase() === "failure";
  const verb = failed ? `tried to ${base(entry.actionType)}` : past(entry.actionType);
  return /** @type {Classification} */ ({ level: "alert", text: `${code(actor)} ${verb} ${what}` });
}

/** @param {Context} context @param {string} what @returns {Classification} */
const record = ({ actor, entry }, what) => ({
  level: "record",
  text: `${code(actor)} ${past(entry.actionType)} ${what}`,
});

/** @param {Context} context */
const subject = ({ entry }) => `${entry.product} ${entry.resourceType} ${code(entry.resourceId)}`.replaceAll("  ", " ");

/** @param {Context} context @param {string} label */
function managed({ entry, token, actor }, label) {
  const failed = entry.actionResult.toLowerCase() === "failure";
  const coraxiaInfra = token?.mint?.repo.toLowerCase() === CORAXIA_REPOSITORY && token.mint.environment === "infra";
  if (coraxiaInfra && !failed) {
    return /** @type {Classification} */ ({
      level: "info",
      text: `Coraxia changed ${entry.product} ${code(entry.resourceId)}: ${entry.description || entry.actionType}`,
    });
  }
  const verb = failed ? `tried to ${base(entry.actionType)}` : past(entry.actionType);
  return /** @type {Classification} */ ({
    level: "alert",
    text: `${code(actor)} ${verb} ${label} ${code(entry.resourceId)}`,
  });
}

/** @param {Context} context @param {string} script */
function ownWorker({ token }, script) {
  const repository = token?.repository?.toLowerCase();
  const name = script.toLowerCase();
  return Boolean(repository) && (name === repository || name.startsWith(`${repository}-`));
}

/** Cloudflare logs every token change twice; the tokens entry beside these is the one that decides. */
const TOKEN_ECHOES = new Set(["tokencreate", "tokenrevoke"]);

/** @param {Context} context @returns {Classification} */
function accountSettings(context) {
  const { entry } = context;
  if (TOKEN_ECHOES.has(squash(entry.description)) && entry.actionResult.toLowerCase() !== "failure") {
    return record(context, `account setting ${code(entry.resourceType)} (${entry.description})`);
  }
  return alert(context, `account setting ${code(entry.resourceType)}`);
}

/** @param {Context} context @returns {Classification} */
function worker(context) {
  const { entry, token, key } = context;
  const script = entry.resourceId;
  // An upload is authorised by the session a deploy opens, so its actor is that delegated service, never a token; nothing
  // serves it until an audited deployment does.
  if (
    key === "workersassetsupload" &&
    (entry.actorType === "" || entry.actorType === "delegated_service") &&
    !entry.tokenId &&
    entry.actionResult.toLowerCase() !== "failure"
  ) {
    return { level: "record", text: `${code(context.actor)} uploaded assets for a Worker deployment` };
  }
  if (key.includes("route")) {
    return token?.repository && entry.actionResult.toLowerCase() !== "failure"
      ? record(context, `Worker route ${code(script)}`)
      : alert(context, `Worker route ${code(script)}`);
  }
  const kind = key.includes("secret") ? "secrets" : key.includes("setting") ? "settings" : "deploy";
  const failed = entry.actionResult.toLowerCase() === "failure";
  if (!failed && ownWorker(context, script)) return record(context, `Worker ${code(script)} (${kind})`);
  const phrase =
    kind === "deploy"
      ? `${failed ? "deploy" : "deployed"} Worker ${code(script)}`
      : `${failed ? "change" : "changed"} ${kind} of Worker ${code(script)}`;
  return { level: "alert", text: `${code(context.actor)} ${failed ? "tried to " : ""}${phrase}` };
}

/** @param {Context} context @returns {Classification} */
function d1(context) {
  const { entry, key } = context;
  const description = squash(entry.description);
  if (key.includes("timetravel") || key.includes("restore") || description.includes("restore")) {
    return alert({ ...context, entry: { ...entry, actionType: "restore" } }, `${subject(context)}`);
  }
  if ((key.includes("query") || description.includes("query")) && entry.actionResult.toLowerCase() !== "failure")
    return record(context, subject(context));
  const preview = context.token?.mint?.environment === "preview" ? context.token.mint.repo : undefined;
  const created = entry.actionType.toLowerCase() === "create";
  if (
    preview &&
    key === "d1database" &&
    (created || entry.actionType.toLowerCase() === "delete") &&
    entry.actionResult.toLowerCase() !== "failure"
  ) {
    const database = created ? "a D1 database" : `D1 database ${code(entry.resourceId)}`;
    return record(context, `${database} for the ${code(preview)} preview`);
  }
  return alert(context, `D1 ${entry.resourceType} ${code(entry.resourceId)}`);
}

/** @param {Context} context @returns {Classification} */
function observability(context) {
  const { entry, key } = context;
  if (entry.actionResult.toLowerCase() !== "failure") {
    // Cloudflare audits every read as a create.
    if (key.includes("telemetry"))
      return { level: "record", text: `${code(context.actor)} ran a Workers Observability query` };
    if (key.endsWith("queries")) return record(context, `Workers Observability saved query ${code(entry.resourceId)}`);
  }
  return alert(context, `Workers Observability ${entry.resourceType} ${code(entry.resourceId)}`);
}

/** @param {AuditEntry} entry */
const automatic = entry =>
  entry.actorType === "system" && !entry.tokenId && entry.actionResult.toLowerCase() !== "failure";

/** @param {Context} context @returns {Classification} */
function dns({ entry, token, actor }) {
  const routine =
    automatic(entry) ||
    (Boolean(token?.changesDns || token?.mint?.environment === "infra") &&
      entry.actionResult.toLowerCase() !== "failure");
  const text = `${code(actor)} ${past(entry.actionType)} DNS ${entry.resourceType} ${code(entry.resourceId)}`;
  return /** @type {Classification} */ ({ level: routine ? "record" : "alert", text });
}

/** @param {Context} context @returns {Classification} */
const certificates = ({ entry, ...rest }) => {
  const what = `${entry.product} ${entry.resourceType} ${code(entry.resourceId)}`.replaceAll("  ", " ");
  return automatic(entry)
    ? record({ entry, ...rest }, `${what} (${entry.description || entry.actionType})`)
    : alert({ entry, ...rest }, what);
};

/** @param {AuditEntry} entry @param {string} kind */
const session = (entry, kind) =>
  [entry.description, entry.actionType].some(value => squash(value).replace(/^sso/, "") === kind);

/** @param {Context} context @returns {Classification} */
function user(context) {
  const { entry, actor } = context;
  const failed = entry.actionResult.toLowerCase() === "failure";
  if (session(entry, "login")) {
    return failed
      ? { level: "alert", text: `${code(actor)} failed to log in to Cloudflare` }
      : { level: "info", text: `${code(actor)} logged in to Cloudflare` };
  }
  if (session(entry, "logout") && !failed) return { level: "record", text: `${code(actor)} logged out of Cloudflare` };
  return alert(context, `the Cloudflare user ${code(entry.resourceId)} (${entry.description || entry.actionType})`);
}

/** @param {string} what @returns {(context: Context) => Classification} */
const storage = what => context =>
  context.entry.actionType.toLowerCase() === "view" && context.entry.actionResult.toLowerCase() !== "failure"
    ? record(context, `${what} ${code(context.entry.resourceId)}`)
    : alert(context, `${what} ${code(context.entry.resourceId)}`);

/** @type {Row[]} */
export const ROWS = [
  {
    name: "access",
    matches: key => ["access", "zerotrust", "cloudflareone"].some(part => key.includes(part)),
    decide: context => managed(context, "Access"),
  },
  {
    name: "turnstile",
    matches: key => key.includes("turnstile") || key.includes("challengewidget"),
    decide: context => managed(context, "Turnstile widget"),
  },
  {
    name: "api-tokens",
    matches: key =>
      key.startsWith("tokens") || key.includes("apitoken") || key.includes("usertoken") || key.includes("accounttoken"),
    decide: context => alert(context, `API token ${code(context.entry.resourceId)}`),
  },
  {
    name: "members",
    matches: key => ["member", "role", "invite"].some(part => key.includes(part)),
    decide: context =>
      alert(context, `account ${context.entry.resourceType || "member"} ${code(context.entry.resourceId)}`),
  },
  {
    name: "account-settings",
    matches: key => key.includes("accountsetting") || key.startsWith("account"),
    decide: accountSettings,
  },
  {
    name: "analytics-engine",
    matches: key => key.startsWith("analyticsengine"),
    decide: context =>
      context.key === "analyticsenginesql" && context.entry.actionResult.toLowerCase() !== "failure"
        ? record(context, "an Analytics Engine SQL query")
        : alert(context, `Analytics Engine ${context.entry.resourceType} ${code(context.entry.resourceId)}`),
  },
  { name: "workers-observability", matches: key => key.startsWith("workersobservability"), decide: observability },
  { name: "d1", matches: key => key.includes("d1"), decide: d1 },
  { name: "kv", matches: key => key.includes("kv"), decide: storage("KV namespace") },
  { name: "r2", matches: key => key.includes("r2"), decide: storage("R2 bucket") },
  { name: "cache", matches: key => key.includes("cache"), decide: storage("cache setting") },
  { name: "workers", matches: key => key.includes("worker"), decide: worker },
  { name: "dns", matches: key => key.includes("dns"), decide: dns },
  { name: "certificates", matches: key => key.startsWith("certificates"), decide: certificates },
  { name: "user", matches: key => key === "user", decide: user },
];

/**
 * @param {AuditEntry} entry
 * @param {KnownToken[]} knownTokens
 * @returns {Classification}
 */
export function classify(entry, knownTokens) {
  const key = squash(`${entry.product} ${entry.resourceType}`);
  const row = ROWS.find(candidate => candidate.matches(key));
  const actor = actorOf(entry);
  if (!row) {
    const what = entry.description ? `: ${entry.description}` : "";
    return {
      level: "alert",
      text: `Unrecognised Cloudflare action ${code(entry.actionType)} on ${code(entry.product)}/${code(entry.resourceType)} by ${code(actor)}${what}`,
    };
  }
  return row.decide({
    entry,
    actor,
    token: entry.tokenId ? knownTokens.find(known => known.tokenId === entry.tokenId) : undefined,
    key,
  });
}

/** @param {AuditEntry} entry */
export function isTokenDeletion(entry) {
  const key = squash(`${entry.product} ${entry.resourceType}`);
  return (
    entry.actionType.toLowerCase() === "delete" && ROWS.find(candidate => candidate.matches(key))?.name === "api-tokens"
  );
}

/** @param {AuditEntry} entry */
export function isTokenCreation(entry) {
  const key = squash(`${entry.product} ${entry.resourceType}`);
  return (
    entry.actionType.toLowerCase() === "create" &&
    entry.actionResult.toLowerCase() !== "failure" &&
    ROWS.find(candidate => candidate.matches(key))?.name === "api-tokens"
  );
}
