/** Matches the CHECK on `channel_alert.kind`. */
export enum ChannelAlertKind {
  /** The channel's booking list (the probe) failed several times in a row. */
  UNREACHABLE = 'UNREACHABLE',
  /** The channel lists bookings, sold a while ago, whose events never reached us. */
  MISSED_BOOKINGS = 'MISSED_BOOKINGS',
  /** No event for longer than usual at that hour (only channels that cannot be probed). */
  SILENT = 'SILENT',
  /** The latest inventory updates to the channel all failed after every attempt. */
  PUSH_FAILING = 'PUSH_FAILING',
}
