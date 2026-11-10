import type {Session} from '@deepseek-ai/dsh-session'
import {WorkError} from '@teloa/contract'
import {readSessionEvents} from './session-events.ts'

export type ConversationInstructionIdentity={sessionId:string;messageId:string;seq:number}
/** 调用方先核对真实本人普通 Agent；这里只取原生指令身份，不读取附件或引用正文。 */
export function readConversationInstructionIdentity(agent:{session:Session}):ConversationInstructionIdentity{
 const session=agent.session,events=readSessionEvents(session),start=events.filter(event=>event.type==='turn/start').at(-1)?.seq
 if(start===undefined||start<session.inheritedEventCount)throw new WorkError('teloa/forbidden','当前会话没有可核验的本轮本人指令。')
 const instructions=events.filter(event=>event.seq>start&&event.type==='user/message'&&event.surfaceOp==='append'&&event.data.source.kind==='user')
 if(instructions.length!==1)throw new WorkError('teloa/forbidden','本轮必须恰有一条真实本人指令。')
 const event=instructions[0]!
 if(event.type!=='user/message'||event.seq<session.inheritedEventCount||![...session.surface.nodes].includes(event.seq))throw new WorkError('teloa/forbidden','原本人指令已被替换或继承，请重新发起修改。')
 return {sessionId:session.id,messageId:event.data.id,seq:event.seq}
}

/** 只读取本轮真实用户消息的文字；运行上下文、历史消息和附件正文均不参与控制选择。 */
export function readConversationInstructionText(agent:{session:Session}):string{
 const identity=readConversationInstructionIdentity(agent),event=readSessionEvents(agent.session).find(event=>event.seq===identity.seq)
 if(event?.type!=='user/message')throw new WorkError('teloa/forbidden','原本人指令不可读取。')
 return event.data.content.filter(part=>part.type==='text').map(part=>part.text).join('\n')
}
