/**
 * R7: only a team's creator can write its memberships (migration 093).
 *
 * Before 093:
 *  - a member could update their OWN membership row (owner_user_id, role,
 *    read_only, team_id…) because the update policy's WITH CHECK only required
 *    owner_user_id = auth.uid();
 *  - any signed-in user could INSERT themselves as an accepted member of any
 *    team whose id they knew (the insert policy never checked team ownership).
 *
 * Invitations are created and accepted server-side with the service role
 * (src/app/api/invite/*, src/app/auth/callback) and must keep working; the
 * owner's Settings actions (toggle view-only, remove coach, revoke invite) use
 * the owner's own session and must keep working.
 *
 * Runs against the LOCAL Supabase stack only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { anonClient, createTeamWithGame, createUser, deleteUsers, serviceClient, type TeamFixture, type TestUser } from './helpers'

let owner: TestUser, editor: TestUser, viewer: TestUser, outsider: TestUser, otherOwner: TestUser
let team: TeamFixture, otherTeam: TeamFixture
let editorRow: string, viewerRow: string

const svc = () => serviceClient()
const ROW = 'id, team_id, user_id, owner_user_id, role, read_only, accepted_at, invite_email'

async function member(user: TestUser | null, opts: { teamId?: string; ownerId?: string; readOnly?: boolean; role?: string; email?: string; accepted?: boolean } = {}) {
  const { data, error } = await svc().from('team_members').insert({
    team_id: opts.teamId ?? team.teamId, owner_user_id: opts.ownerId ?? owner.id, user_id: user?.id ?? null,
    invite_email: opts.email ?? user?.email ?? null, role: opts.role ?? 'coach', read_only: opts.readOnly ?? false,
    accepted_at: opts.accepted === false ? null : new Date().toISOString(),
  }).select('id').single()
  if (error) throw new Error(`member: ${error.message}`)
  return data!.id as string
}
async function row(id: string) {
  return (await svc().from('team_members').select(ROW).eq('id', id).maybeSingle()).data
}

beforeAll(async () => {
  owner = await createUser('r7-owner')
  editor = await createUser('r7-editor')
  viewer = await createUser('r7-viewer')
  outsider = await createUser('r7-outsider')
  otherOwner = await createUser('r7-other')
  team = await createTeamWithGame(owner.id, 'R7-Hawks')
  otherTeam = await createTeamWithGame(otherOwner.id, 'R7-Owls')
  editorRow = await member(editor)
  viewerRow = await member(viewer, { readOnly: true })
})

afterAll(async () => { await deleteUsers([owner, editor, viewer, outsider, otherOwner]) })

beforeEach(async () => {
  // Put the two memberships back to their issued state
  await svc().from('team_members').update({ owner_user_id: owner.id, role: 'coach', read_only: false, team_id: team.teamId, user_id: editor.id }).eq('id', editorRow)
  await svc().from('team_members').update({ owner_user_id: owner.id, role: 'coach', read_only: true, team_id: team.teamId, user_id: viewer.id }).eq('id', viewerRow)
})

describe('no self-escalation by existing members', () => {
  it.each([
    ['take over the issuer field (owner_user_id)', { owner_user_id: 'SELF' }],
    ['give themselves role owner', { role: 'owner' }],
    ['switch off view-only', { read_only: false }],
    ['all of the above at once', { owner_user_id: 'SELF', role: 'owner', read_only: false }],
  ])('a view-only coach cannot %s', async (_label, change: Record<string, unknown>) => {
    const before = await row(viewerRow)
    const patch = Object.fromEntries(Object.entries(change).map(([k, v]) => [k, v === 'SELF' ? viewer.id : v]))
    await viewer.client.from('team_members').update(patch).eq('id', viewerRow)
    expect(await row(viewerRow)).toEqual(before)
  })

  it('a member cannot move their membership to another team, or hand it to another user', async () => {
    const before = await row(editorRow)
    await editor.client.from('team_members').update({ team_id: otherTeam.teamId }).eq('id', editorRow)
    await editor.client.from('team_members').update({ user_id: outsider.id }).eq('id', editorRow)
    expect(await row(editorRow)).toEqual(before)
  })

  it('a member cannot change another member (e.g. switch a colleague out of view-only)', async () => {
    await editor.client.from('team_members').update({ read_only: false }).eq('id', viewerRow)
    expect((await row(viewerRow))!.read_only).toBe(true)
  })

  it('a member cannot add anyone (themselves again, a friend, or a pending invite)', async () => {
    for (const payload of [
      { team_id: team.teamId, user_id: editor.id, owner_user_id: editor.id, role: 'owner', accepted_at: new Date().toISOString() },
      { team_id: team.teamId, user_id: outsider.id, owner_user_id: editor.id, accepted_at: new Date().toISOString() },
      { team_id: team.teamId, user_id: outsider.id, owner_user_id: owner.id, accepted_at: new Date().toISOString() },
      { team_id: team.teamId, invite_email: 'friend@example.test', owner_user_id: editor.id },
    ]) {
      expect((await editor.client.from('team_members').insert(payload)).error).not.toBeNull()
    }
  })

  it('a member cannot remove other members (or anything)', async () => {
    await editor.client.from('team_members').delete().eq('id', viewerRow)
    await viewer.client.from('team_members').delete().eq('team_id', team.teamId)
    expect(await row(viewerRow)).not.toBeNull()
    expect(await row(editorRow)).not.toBeNull()
  })
})

describe('no joining teams you do not own', () => {
  it('a signed-in outsider cannot add themselves to a team, and still cannot read it', async () => {
    const { error } = await outsider.client.from('team_members').insert({
      team_id: team.teamId, user_id: outsider.id, owner_user_id: outsider.id, role: 'owner', accepted_at: new Date().toISOString(),
    })
    expect(error).not.toBeNull()
    expect((await svc().from('team_members').select('id').eq('user_id', outsider.id)).data).toEqual([])
    expect((await outsider.client.from('teams').select('id').eq('id', team.teamId)).data).toEqual([])
    expect((await outsider.client.from('players').select('id').eq('team_id', team.teamId)).data).toEqual([])
  })

  it('an outsider cannot claim a pending invite by writing to it', async () => {
    const invite = await member(null, { email: 'invitee@example.test', accepted: false })
    await outsider.client.from('team_members').update({ user_id: outsider.id, accepted_at: new Date().toISOString() }).eq('id', invite)
    expect(await row(invite)).toMatchObject({ user_id: null, accepted_at: null })
    await svc().from('team_members').delete().eq('id', invite)
  })

  it("another team's owner cannot add members to, or move members into, a team they don't own", async () => {
    expect((await otherOwner.client.from('team_members').insert({
      team_id: team.teamId, user_id: otherOwner.id, owner_user_id: otherOwner.id, accepted_at: new Date().toISOString(),
    })).error).not.toBeNull()
    const mine = await member(outsider, { teamId: otherTeam.teamId, ownerId: otherOwner.id })
    const { error } = await otherOwner.client.from('team_members').update({ team_id: team.teamId }).eq('id', mine)
    expect(error).not.toBeNull()
    expect((await row(mine))!.team_id).toBe(otherTeam.teamId)
    await svc().from('team_members').delete().eq('id', mine)
  })

  it('the team creator cannot assign memberships they issue to another team', async () => {
    const { error } = await owner.client.from('team_members').insert({
      team_id: otherTeam.teamId, user_id: outsider.id, owner_user_id: owner.id, accepted_at: new Date().toISOString(),
    })
    expect(error).not.toBeNull()
  })
})

describe('anonymous visitors', () => {
  it('reading teams or memberships returns nothing (no error), and writing is refused', async () => {
    const anon = anonClient()
    const t = await anon.from('teams').select('id').eq('id', team.teamId)
    expect(t.error).toBeNull()
    expect(t.data).toEqual([])
    const m = await anon.from('team_members').select('id').eq('team_id', team.teamId)
    expect(m.error).toBeNull()
    expect(m.data).toEqual([])
    expect((await anon.from('team_members').insert({ team_id: team.teamId, owner_user_id: owner.id, invite_email: 'x@example.test' })).error).not.toBeNull()
  })
})

describe('the team creator keeps every Settings workflow', () => {
  it('toggle "Can edit" / "View only" (Settings toggleReadOnly)', async () => {
    expect((await owner.client.from('team_members').update({ read_only: false }).eq('id', viewerRow)).error).toBeNull()
    expect((await row(viewerRow))!.read_only).toBe(false)
    expect((await owner.client.from('team_members').update({ read_only: true }).eq('id', viewerRow)).error).toBeNull()
    expect((await row(viewerRow))!.read_only).toBe(true)
  })

  it('remove a coach and revoke a pending invite (Settings revokeInvite)', async () => {
    const temp = await createUser('r7-temp')
    const tempRow = await member(temp)
    const invite = await member(null, { email: 'pending@example.test', accepted: false })
    expect((await owner.client.from('team_members').delete().eq('id', tempRow)).error).toBeNull()
    expect((await owner.client.from('team_members').delete().eq('id', invite)).error).toBeNull()
    expect(await row(tempRow)).toBeNull()
    expect(await row(invite)).toBeNull()
    await deleteUsers([temp])
  })

  it('list the team’s members and invites (Settings), and members still see their colleagues', async () => {
    const asOwner = (await owner.client.from('team_members').select('id').eq('team_id', team.teamId)).data ?? []
    expect(asOwner.map(r => r.id)).toEqual(expect.arrayContaining([editorRow, viewerRow]))
    const asMember = (await editor.client.from('team_members').select('id').eq('team_id', team.teamId)).data ?? []
    expect(asMember.map(r => r.id)).toEqual(expect.arrayContaining([editorRow, viewerRow]))
  })
})

describe('invitations (server-side, service role) are unaffected', () => {
  // Same writes as src/app/api/invite/create, /[token]/accept, /auto-accept and
  // src/app/auth/callback, which all use the service-role client.
  it('create a pending invite, then accept it for the signed-in invitee', async () => {
    const invitee = await createUser('r7-invitee')
    const { data: inv, error } = await svc().from('team_members').insert({
      team_id: team.teamId, invite_token: crypto.randomUUID(), invite_email: invitee.email, role: 'coach', owner_user_id: owner.id,
    }).select('id').single()
    expect(error).toBeNull()
    expect((await svc().from('team_members').update({ user_id: invitee.id, accepted_at: new Date().toISOString(), email: invitee.email }).eq('id', inv!.id)).error).toBeNull()
    expect((await invitee.client.from('teams').select('id').eq('id', team.teamId)).data).toHaveLength(1)
    await deleteUsers([invitee])
  })

  it('invite an existing user directly as accepted (create route, existing-user branch)', async () => {
    const existing = await createUser('r7-existing')
    expect((await svc().from('team_members').insert({
      team_id: team.teamId, invite_token: crypto.randomUUID(), invite_email: existing.email, role: 'coach',
      owner_user_id: owner.id, user_id: existing.id, accepted_at: new Date().toISOString(),
    })).error).toBeNull()
    expect((await existing.client.from('players').select('id').eq('team_id', team.teamId)).data!.length).toBeGreaterThan(0)
    await deleteUsers([existing])
  })
})

describe('memberships created before 093 through the closed gap (cleanup)', () => {
  // 093 stops NEW unauthorised memberships. A row created earlier keeps the
  // access the pre-existing read/write policies give accepted members until the
  // owner removes it. These tests document that, and that cleanup works.
  it('a pre-existing self-issued membership still grants access until removed, cannot be edited by its holder, and the owner can remove it', async () => {
    const intruder = await createUser('r7-intruder')
    const rogue = await member(intruder, { ownerId: intruder.id, role: 'owner' })   // as the old gap allowed

    // Still has the access accepted members get today (needs cleanup)
    expect((await intruder.client.from('teams').select('id').eq('id', team.teamId)).data).toHaveLength(1)
    // Cannot touch the row any more (e.g. hide it by changing team or flags)
    await intruder.client.from('team_members').update({ read_only: false, team_id: otherTeam.teamId }).eq('id', rogue)
    expect(await row(rogue)).toMatchObject({ team_id: team.teamId })
    // The team creator can see it (Settings lists it) and remove it
    expect(((await owner.client.from('team_members').select('id').eq('id', rogue)).data ?? [])).toHaveLength(1)
    expect((await owner.client.from('team_members').delete().eq('id', rogue)).error).toBeNull()
    expect((await intruder.client.from('teams').select('id').eq('id', team.teamId)).data).toEqual([])
    await deleteUsers([intruder])
  })
})
