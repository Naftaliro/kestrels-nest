import { describe, expect, it } from 'vitest';
import {
  addId,
  checkLists,
  emptyPermissionList,
  listIds,
  normalizePlatformId,
  parsePermissionList,
  platformOf,
  removeId,
  serializePermissionList,
  setIds,
} from './permissionLists';

// Exact bytes the server wrote on first start (C:\GHTest\valheim\save\adminlist.txt).
const REAL_ADMIN = '// List admin players ID  ONE per line\r\n';

describe('permission lists', () => {
  it('round-trips the server-created file byte for byte', () => {
    const l = parsePermissionList(REAL_ADMIN);
    expect(listIds(l)).toEqual([]);
    expect(serializePermissionList(l)).toBe(REAL_ADMIN);
    expect(serializePermissionList(emptyPermissionList('adminlist.txt'))).toBe(REAL_ADMIN);
  });

  it('keeps comments, blanks and line endings while adding/removing', () => {
    const src = '// admins\n\nSteam_76561198000000001\n# old friend\nSteam_76561198000000002\n';
    let l = parsePermissionList(src);
    expect(listIds(l)).toEqual(['Steam_76561198000000001', 'Steam_76561198000000002']);
    l = addId(l, '76561198000000003');
    l = addId(l, 'Steam_76561198000000001');
    l = removeId(l, 'Steam_76561198000000002');
    expect(serializePermissionList(l)).toBe('// admins\n\nSteam_76561198000000001\n# old friend\nSteam_76561198000000003\n');
  });

  it('setIds replaces ids but keeps comments', () => {
    const l = setIds(parsePermissionList(REAL_ADMIN), ['PlayFab_ABC123', 'steam_76561198000000009']);
    expect(serializePermissionList(l)).toBe(REAL_ADMIN + 'PlayFab_ABC123\r\nSteam_76561198000000009\r\n');
  });

  it('handles empty and no-trailing-newline files', () => {
    expect(serializePermissionList(parsePermissionList(''))).toBe('');
    const l = parsePermissionList('Steam_76561198000000001');
    expect(serializePermissionList(addId(l, 'Xbox_2535400000000000'))).toBe('Steam_76561198000000001\nXbox_2535400000000000');
  });

  it('normalizes ids', () => {
    expect(normalizePlatformId('76561198000000001')).toBe('Steam_76561198000000001');
    expect(normalizePlatformId(' steam_76561198000000001 ')).toBe('Steam_76561198000000001');
    expect(normalizePlatformId('Steam_123')).toBeNull();
    expect(normalizePlatformId('has space')).toBeNull();
    expect(normalizePlatformId('justtext')).toBeNull();
    expect(normalizePlatformId('playfab_F00D')).toBe('PlayFab_F00D');
    expect(() => addId(parsePermissionList(''), 'nope')).toThrow();
    expect(platformOf('PlayFab_X')).toBe('PlayFab');
    expect(platformOf('Odd_X')).toBe('Unknown');
  });

  it('warns about permitted-list lockout, admin not permitted, banned admins, bare ids', () => {
    const w = checkLists({
      'adminlist.txt': parsePermissionList('Steam_76561198000000001\n76561198000000005\n'),
      'bannedlist.txt': parsePermissionList('Steam_76561198000000001\n'),
      'permittedlist.txt': parsePermissionList('Steam_76561198000000002\n'),
    });
    const msgs = w.map((x) => x.message).join('\n');
    expect(msgs).toMatch(/Only the 1 permitted/);
    expect(msgs).toMatch(/Admin Steam_76561198000000001 is not on the permitted list/);
    expect(msgs).toMatch(/both admin and banned/);
    expect(msgs).toMatch(/no platform prefix/);
  });
});
