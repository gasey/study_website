import type {AnswerResult} from '../lib/api'
export default function RewardOutcome({reward}:{reward:AnswerResult['reward']}){
 if(!reward)return null
 const labels:Record<string,string>={awarded:`+${reward.xp} XP · +${reward.points} reward point`,already_rewarded:'You already earned XP for this question.',daily_cap:'Daily XP limit reached; your practice was saved.',guest:'Sign in to earn XP on future answers.',unofficial:'Practice saved.',incorrect:'Practice saved. A correct answer earns XP.',ineligible:'Practice saved.'}
 return <p className="mt-2 text-xs text-secondary">{labels[reward.status]||'Practice saved.'}</p>
}
