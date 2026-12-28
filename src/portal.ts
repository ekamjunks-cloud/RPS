// Which site this copy of the game is built for. The website build ("web") behaves exactly as before.
//  itch:       runs in a frame on itch.io. Sign-in is email only, links go to rps10.online.
//  crazygames: no sign-in, no links to the website, no own fullscreen key (their rules), and uses their SDK.
export type Platform = 'web' | 'itch' | 'crazygames';
export const PLATFORM = (import.meta.env.VITE_PLATFORM || 'web') as Platform;
export const IS_WEB = PLATFORM === 'web';
export const IS_CRAZY = PLATFORM === 'crazygames';
export const WEBSITE = 'https://rps10.online/';

let sdk: any = null; // set only when CrazyGames' SDK is loaded and working
let playing = false;
let loading = false;
/** Every SDK call goes through here: a problem in it must never stop the game. */
function tell(f: (s: any) => unknown) {
  if (!sdk) return;
  try { Promise.resolve(f(sdk)).catch(() => {}); } catch {}
}

/** Starts the CrazyGames SDK. Gives up after 3 seconds, so an ad blocker can't keep the game from loading. */
export async function initPortal(onSettings: (s: { muteAudio: boolean; disableChat: boolean }) => void) {
  if (!IS_CRAZY) return;
  const s = (window as any).CrazyGames?.SDK;
  if (!s) return;
  try {
    await Promise.race([s.init(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 3000))]);
    if (s.environment === 'disabled') return;
    sdk = s;
  } catch { return; }
  loading = true;
  tell(x => x.game.loadingStart());
  const apply = (v: any) => onSettings({ muteAudio: !!(v && v.muteAudio), disableChat: !!(v && v.disableChat) });
  tell(x => { apply(x.game.settings); x.game.addSettingsChangeListener(apply); });
}
export function portalLoaded() {
  if (!loading) return;
  loading = false;
  tell(s => s.game.loadingStop());
}
/** Tells CrazyGames when a match is being played and when it isn't. */
export function portalPlaying(on: boolean) {
  if (on === playing) return;
  playing = on;
  tell(s => on ? s.game.gameplayStart() : s.game.gameplayStop());
}
/** The room code from a CrazyGames invite link, if the player opened one. */
export function portalRoom(): string | null {
  try { return sdk ? sdk.game.getInviteParam('room') || null : null; } catch { return null; }
}
/** A CrazyGames link that opens this friend room. Empty when the SDK isn't there: the room code still works. */
export function portalRoomLink(code: string): string {
  try { const l = sdk ? sdk.game.inviteLink({ room: code }) : ''; return typeof l === 'string' ? l : ''; } catch { return ''; }
}
