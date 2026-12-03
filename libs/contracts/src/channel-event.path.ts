/** Where a channel posts its events. Shared so the API route and the simulator cannot drift. */
export const channelEventPath = (channelCode: string): string =>
  `/channels/${encodeURIComponent(channelCode)}/events`;
