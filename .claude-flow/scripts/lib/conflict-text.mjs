// managed by the flow -- an update replaces this file
export function mixesLineEndings(content) {
  return content.includes('\r\n') && /(?<!\r)\n/.test(content);
}

export function holdsMarkerLine(text) {
  return /^(<<<<<<<|=======|>>>>>>>|\|\|\|\|\|\|\|)/m.test(text);
}

export function settledText(content, text) {
  return text !== null && !mixesLineEndings(content) && !holdsMarkerLine(text) ? text : null;
}
