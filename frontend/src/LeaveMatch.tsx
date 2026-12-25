import { service } from './api'
import { tr, sinhala } from './lang'
import { clearRoom } from './state'
import { ErrorLine, useAction } from './ui'

export function LeaveMatch({roomId,gameId,onLeave}:{roomId:string;gameId:string;onLeave:()=>void}) {
  const {busy,error,run}=useAction()
  return <>
        <p>{sinhala?'ඔබට මේ අසුනට නැවත එන්න බැහැ. තවත් ක්‍රීඩකයෙක් ඉන්නවා නම් විනාඩි 1යි තත්පර 20කට පසු බොට් කෙනෙක් ඔබේ අත ගහනවා.':'You cannot reclaim this seat. If others stay, a bot takes your place after 1 minute 20 seconds.'}</p><ErrorLine silent error={error} />
        <button className="button primary" disabled={busy} onClick={() => void run(async () => {
          const result = await service.gameLeave(gameId)
          clearRoom(roomId, result.room_version)
          onLeave()
        })}>{tr('Leave match')}</button>
  </>
}
