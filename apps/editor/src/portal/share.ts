// Portal：チームで共有された Matsuko Editor のプロジェクト（docs/cloud-sync-plan.md の段階 4）
export interface EdShare { pj: string; pjName: string; prov: 'od' | 'gd'; fid: string; name: string; ownerName: string; mine: boolean; editor: string; editorName: string; saved: number; at: number }
/** チームで共有された Matsuko Editor のプロジェクト（段階 4）の 1 行の説明 */
export function shareMeta(e: EdShare): string {
  return (e.pjName || 'チーム') + '・' + (e.editor ? (e.editorName || 'メンバー') + ' が編集中' : e.mine ? '自分のファイル' : (e.ownerName || 'メンバー') + ' のファイル');
}
