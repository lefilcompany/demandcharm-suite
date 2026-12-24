import { describe, it, expect } from 'vitest';
import { offlineDemandsForUser, scopeOfflineDemands } from './offlineDemandScope';
import { demandCacheScope } from '../../supabase/functions/demands-read/cacheScope';
describe('requester visibility cache isolation', () => {
  it('two requesters never share a server list', () => {
    expect(demandCacheScope('alice', 'requester')).not.toEqual(demandCacheScope('bob', 'requester'));
  });
  it('a role change cannot reuse an earlier list', () => {
    expect(demandCacheScope('alice', 'requester')).not.toEqual(demandCacheScope('alice', 'executor'));
  });
  it('rejects offline rows saved by a different account', () => {
    expect(offlineDemandsForUser(scopeOfflineDemands([{id:'other'}], 'bob'), 'alice')).toEqual([]);
  });
  it('rejects old unscoped rows saved before the permission change', () => {
    expect(offlineDemandsForUser([{id:'old'}], 'alice')).toEqual([]);
  });
  it('keeps only the current account newly authorized rows', () => {
    expect(offlineDemandsForUser(scopeOfflineDemands([{id:'own'}], 'alice'), 'alice')).toEqual([expect.objectContaining({id:'own'})]);
  });
});
