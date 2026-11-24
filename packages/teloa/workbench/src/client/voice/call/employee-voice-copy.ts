const labels = {
  call: ['语音通话', '語音通話', 'Voice call'],
  preparing: ['正在打开原会话…', '正在開啟原對話…', 'Opening the original conversation…'],
  connecting: ['正在连接…', '正在連線…', 'Connecting…'],
  listening: ['正在听，请说话', '正在聆聽，請說話', 'Listening — go ahead'],
  speaking: ['正在回答', '正在回答', 'Speaking'],
  thinking: [
    '正在处理，结果会留在原会话',
    '正在處理，結果會留在原對話',
    'Working — results stay in the original conversation',
  ],
  recording: ['正在听你说话…', '正在聆聽你的說話…', 'Listening to you…'],
  muted: ['麦克风已静音', '麥克風已靜音', 'Microphone muted'],
  mute: ['静音', '靜音', 'Mute'],
  unmute: ['取消静音', '取消靜音', 'Unmute'],
  hangup: ['挂断', '掛斷', 'End call'],
  interrupt: ['打断回答', '打斷回答', 'Interrupt'],
  conversation: ['查看会话', '查看對話', 'View conversation'],
  ended: ['通话已结束', '通話已結束', 'Call ended'],
  dismiss: ['关闭', '關閉', 'Dismiss'],
  missing: [
    '请在设置的语音服务中配置识别与播报。',
    '請在設定的語音服務中設定識別與播報。',
    'Configure recognition and speech output in Settings > Voice service.',
  ],
  denied: [
    '未取得麦克风权限，请允许后重试。',
    '未取得麥克風權限，請允許後重試。',
    'Microphone permission was denied. Allow access and try again.',
  ],
  failed: [
    '通话暂不可用，可在原会话中继续。',
    '通話暫不可用，可在原對話中繼續。',
    'Call unavailable. Continue in the original conversation.',
  ],
  play: ['播放回答', '播放回答', 'Play reply'],
  send: ['结束这句话', '結束這句說話', 'Finish speaking'],
  note: [
    '语音内容会作为消息进入原会话，沿用原有授权。',
    '語音內容會作為訊息進入原對話，沿用原有授權。',
    'Voice messages enter the original conversation with its existing permissions.',
  ],
  closeFailed: [
    '尚未确认媒体关闭，请重试挂断。',
    '尚未確認媒體關閉，請重試掛斷。',
    'Media closure is not confirmed. Retry ending the call.',
  ],
} as const
export function employeeVoiceCopy(locale: string, key: keyof typeof labels) {
  return labels[key][locale === 'zh-CN' ? 0 : locale.startsWith('zh-') ? 1 : 2]
}
