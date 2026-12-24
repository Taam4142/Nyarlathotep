/**
 * The date on the user's own clock, YYYY-MM-DD. Not toISOString(): that is the
 * date in London, so before 07:00 in Bangkok an export was dated yesterday.
 */
export const localDate = (d = new Date()): string =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-");
