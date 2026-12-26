import { Camera } from "lucide-react"
import { useRef, useState, type FormEvent } from 'react'
import { updateProfile } from './api'
import { say } from './garden'
import { tr } from './lang'
import { avatarChoices, type Profile } from './protocol'
import { Avatar, ErrorLine, useAction } from './ui'

async function thumbnail(file:File){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8*1024*1024)throw Error()
  const image=await createImageBitmap(file)
  try{
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=192
    const ctx=canvas.getContext('2d')
    if(!ctx)throw Error()
    const side=Math.min(image.width,image.height)
    ctx.fillStyle='#183c31'
    ctx.fillRect(0,0,192,192)
    ctx.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,192,192)
    return canvas.toDataURL('image/jpeg',.85)
  }finally{image.close()}
}

export function ProfileEditor({ player, locked = false, close }: { player: Profile; locked?: boolean; close: () => void }) {
  const picker=useRef<HTMLInputElement>(null)
  const [photo,preview]=useState('')
  const [processing,prepare]=useState(false)
  const [photoError,warn]=useState('')
  function choose(id:string){preview('');warn('');setAvatar(id)}
  async function upload(file:File){
    prepare(true);warn('')
    try{preview(await thumbnail(file))}
    catch{warn(say('Choose a JPG, PNG or WebP image up to 8 MB.','8 MB දක්වා JPG, PNG හෝ WebP රූපයක් තෝරන්න.'))}
    finally{prepare(false)}
  }
  const [name, setName] = useState(player.display_name)
  const [avatar, setAvatar] = useState(player.avatar_id ?? 'auto')
  const { busy, error, run } = useAction()
  const valid = name.trim().length > 0 && [...name.trim()].length <= 40
  function save(event: FormEvent) {
    event.preventDefault()
    if (!valid || locked || busy || processing) return
    void run(async () => { await updateProfile(name.trim(), avatar, photo.split(',')[1]); close() })
  }
  return <form className="profile-editor" onSubmit={save}>
    <div className="profile-preview">{photo?<img className="avatar player-photo" src={photo} alt=""/>:<Avatar name={name.trim() || player.display_name} avatarId={avatar}/>}<strong>{name.trim() || player.display_name}</strong></div>
    {locked && <p role="status">{say('Finish the current match before editing your profile.', 'පැතිකඩ වෙනස් කිරීමට දැනට පවතින තරගය අවසන් කරන්න.')}</p>}
    <label className="field">{tr('Display name')}<input autoComplete="nickname" required value={name} onChange={e => setName(e.target.value)} disabled={locked || busy || processing}/></label>
    <fieldset disabled={locked || busy || processing}>
      <legend>{tr('Choose avatar')}</legend>
      <input ref={picker} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{
        const file=e.target.files?.[0];e.target.value=''
        if(file)void upload(file)
      }}/>
      <button className="button secondary" type="button" onClick={()=>picker.current?.click()}><Camera size={18}/>{say('Choose photo','ඡායාරූපයක් තෝරන්න')}</button>
      <small>{say('Visible to players. Pick a preset to remove your photo.','අනෙක් ක්‍රීඩකයන්ට පෙනේ. ඡායාරූපය ඉවත් කිරීමට පහතින් රූපයක් තෝරන්න.')}</small>
      <ErrorLine error={photoError}/>
      <button type="button" className="profile-auto" aria-pressed={!photo && avatar === 'auto'} onClick={() => choose('auto')}><Avatar name={name.trim() || player.display_name}/><span>{say('Automatic avatar', 'ස්වයංක්‍රීය රූපය')}</span>{!photo && avatar === 'auto' && <span aria-hidden="true">✓</span>}</button>
      <div className="avatar-grid">
        {avatarChoices.slice(1).map((id, i) => <button key={id} type="button" className="avatar-choice" aria-label={say('Portrait', 'රූපය') + ' ' + String(i + 1).padStart(2, '0')} aria-pressed={!photo && avatar === id} onClick={() => choose(id)}><Avatar name={name} avatarId={id}/>{!photo && avatar === id && <span className="avatar-check" aria-hidden="true">✓</span>}</button>)}
      </div>
    </fieldset>
    <ErrorLine error={error}/>
    <button className="button primary full" disabled={locked || busy || processing || !valid}>{busy ? tr('Please wait…') : tr('Save profile')}</button>
  </form>
}
