/**
 * Who a piece of writing work is done for. An owner asked for it (`actorId` is theirs, and
 * the work is audited as theirs), or Autopilot wrote it for the organization with nobody
 * signed in (`actorId` null): then nothing is audited, the stored work has no author, and a
 * request it leads to says it came from AdNest's AI and why. The organization always comes
 * from the signed-in owner's profile, or from the organization's own sync job; never from a
 * request.
 */
export type WorkCaller = {
  organizationId: string;
  actorId: string | null;
  /** Why Autopilot wrote it, in a sentence for the owner. Only with `actorId` null. */
  autopilotReason?: string;
};

/** The reason on a request Autopilot made, when it gave none of its own. */
export const AUTOPILOT_REASON = 'Written by Autopilot for your approval.';
