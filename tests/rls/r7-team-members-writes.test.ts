/**
 * R7: only a team's creator can write its memberships (migration 093).
 * Before 093 a member could promote themselves (owner_user_id/role/read_only on
 * their own row) and any signed-in user could insert themselves into any team
 * whose id they knew. Runs against the LOCAL Supabase stack only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTeamWithGame, createUser, deleteUsers, serviceClient, type TeamFixture, type TestUser } from './helpers'

let owner: TestUser, editor: TestUser, viewer: TestUser, outsider: TestUser
let team: TeamFixture

const svc = () => serviceClient()

async function member(user: TestUser, readOnly = false) {
  const { data, error } = await svc().from('team_members').insert({
    team_id: team.teamId, owner_user_id: owner.id, user_id: user.id, invite_email: user.email,
    role: 'coach', read_only: readOnly, accepted_at: new Date().toISOString(),
  }).select('id').single()
  if (error) throw new Error(`member: ${error.message}`)
  return data!.id as string
}

beforeAll(async () => {
  owner = await createUser('r7-owner')
  editor = await createUser('r7-editor')
  viewer = await createUser('r7-viewer')
  outsider = await createUser('r7-outsider')
  team = await createTeamWithGame(owner.id, 'R7-Hawks')
  await member(editor)
  await member(viewer, true)
})

afterAll(async () => { await deleteUsers([owner, editor, viewer, outsider]) })

describe('memberships: only the team owner can change them', () => {
  it('a view-only coach cannot promote themselves or clear view-only', async () => {
    const { data: row } = await svc().from('team_members').select('id').eq('user_id', viewer.id).single()
    await viewer.client.from('team_members').update({ owner_user_id: viewer.id, role: 'owner', read_only: false }).eq('id', row!.id)
    const after = (await svc().from('team_members').select('owner_user_id, role, read_only').eq('id', row!.id).single()).data!
    expect(after).toEqual({ owner_user_id: owner.id, role: 'coach', read_only: true })
  })

  it('a signed-in outsider cannot add themselves to a team, and still cannot read it', async () => {
    const { error } = await outsider.client.from('team_members').insert({
      team_id: team.teamId, user_id: outsider.id, owner_user_id: outsider.id, role: 'owner', accepted_at: new Date().toISOString(),
    })
    expect(error).not.toBeNull()
    expect((await svc().from('team_members').select('id').eq('user_id', outsider.id)).data).toEqual([])
    expect((await outsider.client.from('teams').select('id').eq('id', team.teamId)).data).toEqual([])
  })

  it('an editor cannot add or remove other members', async () => {
    const add = await editor.client.from('team_members').insert({
      team_id: team.teamId, user_id: outsider.id, owner_user_id: editor.id, accepted_at: new Date().toISOString(),
    })
    expect(add.error).not.toBeNull()
    await editor.client.from('team_members').delete().eq('user_id', viewer.id)
    expect((await svc().from('team_members').select('id').eq('user_id', viewer.id)).data).toHaveLength(1)
  })

  it('the owner can still toggle view-only and remove a coach (Settings)', async () => {
    const { data: row } = await svc().from('team_members').select('id').eq('user_id', viewer.id).single()
    expect((await owner.client.from('team_members').update({ read_only: false }).eq('id', row!.id)).error).toBeNull()
    expect((await svc().from('team_members').select('read_only').eq('id', row!.id).single()).data!.read_only).toBe(false)
    expect((await owner.client.from('team_members').update({ read_only: true }).eq('id', row!.id)).error).toBeNull()

    const temp = await createUser('r7-temp')
    const tempRow = await member(temp)
    expect((await owner.client.from('team_members').delete().eq('id', tempRow)).error).toBeNull()
    expect((await svc().from('team_members').select('id').eq('id', tempRow)).data).toEqual([])
    await deleteUsers([temp])
  })

  it('members can still read their own team’s memberships (unchanged)', async () => {
    const { data } = await editor.client.from('team_members').select('id').eq('team_id', team.teamId)
    expect((data ?? []).length).toBeGreaterThanOrEqual(2)
  })
})
