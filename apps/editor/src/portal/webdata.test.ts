import { describe, it, expect } from 'vitest';
import { sortProjects, filterProjects, thumbBg, folderLink, folderService, type WebProject } from './webdata';

const P = (id: string, name: string, created: number, roles: string[] = []): WebProject => ({ id, name, created, roles, members: 1 });

describe('Portal の Web 版のプロジェクト', () => {
  it('新しく作ったものから並べる', () => {
    expect(sortProjects([P('a', 'A', 1), P('b', 'B', 3), P('c', 'C', 2)]).map((p) => p.id)).toEqual(['b', 'c', 'a']);
  });
  it('名前と役割で絞り込む', () => {
    const xs = [P('a', '探偵放送部', 1, ['管理者']), P('b', 'News', 2, ['閲覧者'])];
    expect(filterProjects(xs, '探偵').map((p) => p.id)).toEqual(['a']);
    expect(filterProjects(xs, 'news').map((p) => p.id)).toEqual(['b']);
    expect(filterProjects(xs, '閲覧').map((p) => p.id)).toEqual(['b']);
    expect(filterProjects(xs, '  ')).toHaveLength(2);
  });
});

describe('thumbBg', () => {
  const p = { id: 'a', name: 'A', created: 1, roles: [], members: 1 };
  it('画像があれば、その画像', () => {
    expect(thumbBg({ ...p, thumb: 'data:image/jpeg;base64,AAAA' }, 'red')).toBe('url(data:image/jpeg;base64,AAAA) center/cover no-repeat');
  });
  it('なければ、代わりの色', () => {
    expect(thumbBg(p, 'red')).toBe('red');
  });
  it('形の違うものは使わない', () => {
    expect(thumbBg({ ...p, thumb: 'javascript:alert(1)' }, 'red')).toBe('red');
    expect(thumbBg({ ...p, thumb: 'data:image/jpeg;base64,AA);x' }, 'red')).toBe('red');
  });
  it('共有フォルダーのリンクは https のものだけ出す', () => {
    const p = P('a', 'A', 1);
    expect(folderLink({ ...p, folder: 'https://1drv.ms/f/s!x' })).toBe('https://1drv.ms/f/s!x');
    expect(folderLink({ ...p, folder: 'javascript:alert(1)' })).toBe('');
    expect(folderLink({ ...p, folder: 'http://example.com/' })).toBe('');
    expect(folderLink(p)).toBe('');
    expect(folderService('https://1drv.ms/f/s!x')).toBe('OneDrive');
    expect(folderService('https://contoso-my.sharepoint.com/:f:/g/x')).toBe('OneDrive');
    expect(folderService('https://drive.google.com/drive/folders/1')).toBe('Google ドライブ');
    expect(folderService('https://www.dropbox.com/scl/fo/x')).toBe('Dropbox');
    expect(folderService('https://nas.example.jp/share')).toBe('共有フォルダー');
  });
});
