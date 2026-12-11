// Yahibo Studio Portal の Web 版：サーバーの Scenario Writer のプロジェクト（/api/projects）を並べる・絞り込む

export interface WebProject { id: string; name: string; created: number; roles: string[]; members: number; thumb?: string; edited?: number; folder?: string }

/** 一覧のサムネイルの背景（Scenario Writer が送った画像。なければ名前から作った色） */
export function thumbBg(p: WebProject, fallback: string): string {
  return p.thumb && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.thumb) ? 'url(' + p.thumb + ') center/cover no-repeat' : fallback;
}

/** 新しく作ったものから */
export function sortProjects(xs: WebProject[]): WebProject[] {
  return xs.slice().sort((a, b) => (b.created || 0) - (a.created || 0));
}

/** 名前と役割で絞り込む（大文字・小文字を区別しない） */
export function filterProjects(xs: WebProject[], q: string): WebProject[] {
  const k = q.trim().toLowerCase();
  if (!k) return xs;
  return xs.filter((p) => (p.name + ' ' + p.roles.join(' ')).toLowerCase().includes(k));
}

/** チームの共有フォルダーのリンク（https のものだけ。ほかは出さない） */
export function folderLink(p: WebProject): string {
  const s = typeof p.folder === 'string' ? p.folder : '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

/** 共有フォルダーのサービスの名前（リンクのホストから） */
export function folderService(url: string): string {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return ''; }
  if (host === '1drv.ms' || host.endsWith('onedrive.live.com') || host.endsWith('.sharepoint.com')) return 'OneDrive';
  if (host === 'drive.google.com') return 'Google ドライブ';
  if (host.endsWith('dropbox.com')) return 'Dropbox';
  if (host.endsWith('icloud.com')) return 'iCloud Drive';
  return '共有フォルダー';
}
