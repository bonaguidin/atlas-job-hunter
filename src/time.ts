/** Hour, minute and date in the given IANA time zone, e.g. America/Chicago. */
export function localTime(d: Date, timeZone: string): { hour: number; minute: number; date: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  return {
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    date: `${get("year")}-${get("month")}-${get("day")}`,
  };
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m ?? 0);
};

/** True when local time is within [start, end). */
export function inWindow(d: Date, timeZone: string, [start, end]: [string, string]): boolean {
  const { hour, minute } = localTime(d, timeZone);
  const now = hour * 60 + minute;
  return now >= toMinutes(start) && now < toMinutes(end);
}
