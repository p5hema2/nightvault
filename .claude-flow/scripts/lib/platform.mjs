// managed by the flow -- an update replaces this file
export function platformRefusal(platform = process.platform) {
  if (platform === 'linux') return null;
  return `the flow runs on Linux or WSL2 only (it reads /proc for its processes); this is ${platform} -- run it in WSL2 or on Linux. Nothing was changed.`;
}
