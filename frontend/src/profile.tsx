import { useState, type FormEvent } from 'react'
import { updateProfile } from './api'
import { say } from './garden'
import { tr } from './lang'
import { avatarChoices, type Profile } from './protocol'
import { Avatar, ErrorLine, useAction } from './ui'

export function ProfileEditor({ player, locked = false, close }: { player: Profile; locked?: boolean; close: () => void }) {
  const [name, setName] = useState(player.display_name)
  const [avatar, setAvatar] = useState(player.avatar_id ?? 'auto')
  const { busy, error, run } = useAction()
  const valid = name.trim().length > 0 && [...name.trim()].length <= 40
  function save(event: FormEvent) {
    event.preventDefault()
    if (!valid || locked || busy) return
    void run(async () => { await updateProfile(name.trim(), avatar); close() })
  }
  return <form className="profile-editor" onSubmit={save}>
    <div className="profile-preview"><Avatar name={name.trim() || player.display_name} avatarId={avatar}/><strong>{name.trim() || player.display_name}</strong></div>
    {locked && <p role="status">{say('Finish the current match before editing your profile.', 'පැතිකඩ වෙනස් කිරීමට දැනට පවතින තරගය අවසන් කරන්න.')}</p>}
    <label className="field">{tr('Display name')}<input autoComplete="nickname" required value={name} onChange={e => setName(e.target.value)} disabled={locked || busy}/></label>
    <fieldset disabled={locked || busy}>
      <legend>{tr('Choose avatar')}</legend>
      <button type="button" className="profile-auto" aria-pressed={avatar === 'auto'} onClick={() => setAvatar('auto')}><Avatar name={name.trim() || player.display_name}/><span>{say('Automatic avatar', 'ස්වයංක්‍රීය රූපය')}</span>{avatar === 'auto' && <span aria-hidden="true">✓</span>}</button>
      <div className="avatar-grid">
        {avatarChoices.slice(1).map((id, i) => <button key={id} type="button" className="avatar-choice" aria-label={say('Portrait', 'රූපය') + ' ' + String(i + 1).padStart(2, '0')} aria-pressed={avatar === id} onClick={() => setAvatar(id)}><Avatar name={name} avatarId={id}/>{avatar === id && <span className="avatar-check" aria-hidden="true">✓</span>}</button>)}
      </div>
    </fieldset>
    <ErrorLine error={error}/>
    <button className="button primary full" disabled={locked || busy || !valid}>{busy ? tr('Please wait…') : tr('Save profile')}</button>
  </form>
}
