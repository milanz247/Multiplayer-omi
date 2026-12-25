import {say as t} from './garden'

export function jokerName(id:number){
  return id===52?t('Black Joker','කළු ජෝකර්'):t('Red Joker','රතු ජෝකර්')
}

export function HigannaJoker({id}:{id:number}){
  const ink=id===52?'#141c29':'#bc142d'
  return <span className="hg-paper"><span className="card card-face" role="img" aria-label={jokerName(id)}>
    <svg className="classic-card-art" viewBox="0 0 100 140" aria-hidden="true" fill={ink}>
      <rect width="100" height="140" fill="#fffdf9"/>
      {[0,180].map(angle=><g key={angle} transform={`rotate(${angle} 50 70)`}>
        <text x="4" y="16" fontFamily="Georgia,serif" fontWeight="bold" fontSize="16">JK</text>
        <path d="M13 19l5 7-5 7-5-7z"/>
      </g>)}
      <g stroke={ink} strokeWidth="1.9" strokeLinejoin="round" strokeLinecap="round">
        <path d="M50 18L90 69 50 121 10 69Z" fill="#fcf3da" stroke="#c99838"/>
        <path d="M20 84Q50 98 80 84L66 106 59 97 50 115 41 97 34 106Z"/>
        <path d="M29 63Q27 84 50 94Q73 84 71 63Z" fill="#fffaf0"/>
        <path d="M37 70q4-5 8 0m10 0q4-5 8 0M41 79q9 10 18 0" fill="none"/>
        <path d="M27 64Q24 43 13 51Q20 27 39 44Q35 23 57 19Q47 27 59 44Q79 28 87 51Q76 42 73 64Z"/>
        <path d="M39 44L50 57 59 44 55 61H44Z" fill="#efbc4f" stroke="none"/>
        <path d="M26 59Q50 53 74 59L72 66Q50 60 28 66Z" fill="#efbc4f"/>
        {[[13,52],[57,19],[87,52],[50,115]].map(([x,y])=><circle key={x} cx={x} cy={y} r="4" fill="#efbc4f"/>)}
      </g>
      <text x="37" y="135" textAnchor="middle" fontFamily="Georgia,serif" fontSize="15" fontWeight="bold">JOKER</text>
    </svg>
  </span></span>
}
