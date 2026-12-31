/** iPads say they are Macs, but Macs have no touchscreen. */
export const isPhoneOrTablet = (): boolean =>
  /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
