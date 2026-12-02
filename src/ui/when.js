/** @param {string} iso */
export const when = iso =>
  new Date(iso.endsWith("Z") ? iso : `${iso}Z`).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/London",
  });
