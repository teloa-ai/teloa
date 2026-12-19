import type {Context} from "./platform/index.js"
/** 宿主桌面动作只供本机连接；远程浏览器看不到宿主打开的窗口。 */
export function installDesktopAppVisibility(ctx:Context):void{
 if(ctx.remote.$host.isLoopback)return
 const HiddenDesktopAction=()=>null
 for(const name of [
  'conversation.session.header.utilities',
  'sidebar.right.tab.files.actions',
  'sidebar.right.tab.document.actions',
  'sidebar.right.tab.document.unpreviewable',
  'deliverables.file.actions',
  'deliverables.review.file.actions',
 ] as const){
  ctx.slots.inject(name,()=>ctx.slots.register({name,id:'open-in-app',priority:-100},HiddenDesktopAction))
 }
}
