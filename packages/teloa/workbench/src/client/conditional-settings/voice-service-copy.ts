const copy = {
  prepareLocalAsr: [
    '下载并准备本地识别',
    '下載並準備本機識別',
    'Download and prepare local recognition',
  ],
  manageLocalAsr: ['管理本地识别模型', '管理本機識別模型', 'Manage local recognition model'],
  customVoice: ['自定义音色', '自訂聲線', 'Custom voice'],
  voicePending: [
    '试听后选用，当前音色暂不更改。',
    '試聽後選用，目前聲線暫不更改。',
    'Preview, then apply to change your call voice.',
  ],
  voices: ['音色', '聲線', 'Voices'],
  currentVoice: ['当前音色', '目前聲線', 'Current voice'],
  mandarin: ['普通话', '普通話', 'Mandarin'],
  listen: ['试听', '試聽', 'Preview'],
  useVoice: ['选用', '選用', 'Use voice'],
  configureBeforePreview: [
    '先在下方配置 MiniMax 语音凭据，即可试听和选用。',
    '請先在下方設定 MiniMax 語音憑據，即可試聽及選用。',
    'Configure your MiniMax speech credential below to preview and use voices.',
  ],
  advancedVoice: [
    '模型、凭据与自定义音色',
    '模型、憑據及自訂聲線',
    'Model, credential and custom voice',
  ],
  voiceApplied: ['音色已选用', '已選用聲線', 'Voice applied'],
  title: ['语音服务', '語音服務', 'Voice service'],
  lead: [
    '选择语音播报服务，配置模型与音色。通话中的工作仍在原会话里继续。',
    '選擇語音播報服務，設定模型與聲線。通話中的工作仍在原對話繼續。',
    'Choose a speech provider, model, and voice. Work continues in the original conversation during calls.',
  ],
  speech: ['语音播报', '語音播報', 'Speech output'],
  provider: ['播报厂商', '播報供應商', 'Speech provider'],
  model: ['模型', '模型', 'Model'],
  voice: ['音色 ID', '聲線 ID', 'Voice ID'],
  active: ['当前用于通话播报', '目前用於通話播報', 'Used for call speech'],
  saveFirst: [
    '保存配置后可试听当前音色。',
    '儲存設定後可試聽目前聲線。',
    'Save these settings before previewing this voice.',
  ],
  recognition: ['语音识别', '語音識別', 'Speech recognition'],
  asrHint: [
    '识别与播报服务独立配置。语音通话需要两者可用。',
    '識別與播報服務分開設定。語音通話需要兩者均可用。',
    'Recognition and speech output are configured separately. Calls need both to be available.',
  ],
  asrKey: ['MiniMax 识别 API Key', 'MiniMax 識別 API Key', 'MiniMax recognition API Key'],
  saveAsr: ['保存识别凭据', '儲存識別憑據', 'Save recognition credential'],
  asrProvider: ['识别来源', '識別來源', 'Recognition source'],
  asrCloud: ['MiniMax 云端', 'MiniMax 雲端', 'MiniMax cloud'],
  asrLocal: ['SenseVoice 本机', 'SenseVoice 本機', 'SenseVoice local'],
  saveAsrSettings: ['保存识别设置', '儲存識別設定', 'Save recognition settings'],
  asrLocalHint: [
    '复用本机语音输入的 SenseVoice 模型；无需 API Key。尚未就绪时，请到语音输入设置准备模型。',
    '沿用本機語音輸入的 SenseVoice 模型；毋須 API Key。尚未就緒時，請到語音輸入設定準備模型。',
    'Uses the local SenseVoice model from voice input; no API Key is needed. If it is not ready, prepare the model in voice input settings.',
  ],
  ready: ['已就绪', '已就緒', 'Ready'],
  notReady: ['尚未就绪', '尚未就緒', 'Not ready'],
  key: ['API Key', 'API Key', 'API Key'],
  configured: ['已保存凭据', '已儲存憑據', 'Credential saved'],
  missing: ['尚未配置', '尚未設定', 'Not configured'],
  replace: ['输入新密钥以替换', '輸入新密鑰以替換', 'Enter a new key to replace it'],
  hint: [
    '密钥保存在当前宿主的凭据存储中，不会返回浏览器。',
    '密鑰儲存在目前宿主的憑據儲存中，不會返回瀏覽器。',
    'The key is stored in the current host’s credential store and is never returned to the browser.',
  ],
  save: ['保存', '儲存', 'Save'],
  cancel: ['取消', '取消', 'Cancel'],
  test: ['测试并试听', '測試並試聽', 'Test and preview'],
  stop: ['停止试听', '停止試聽', 'Stop preview'],
  testing: ['正在生成试听…', '正在產生試聽…', 'Generating preview…'],
  passed: ['播报验证通过', '播報驗證通過', 'Speech output verified'],
  recognized: ['识别结果', '識別結果', 'Transcription'],
  callEntry: [
    '在员工详情点击语音开始通话；首次使用需要允许麦克风。',
    '在員工詳情按語音開始通話；首次使用需要允許麥克風。',
    'Start a call from Voice in employee details. Allow microphone access the first time.',
  ],
  locked: [
    '凭据存储暂不可写，请先检查凭据存储设置。',
    '憑據儲存暫不能寫入，請先檢查憑據儲存設定。',
    'The credential store is not writable. Check its settings first.',
  ],
  failed: [
    '语音服务暂不可用，请检查凭据或稍后重试。',
    '語音服務暫不可用，請檢查憑據或稍後重試。',
    'Voice service is unavailable. Check the credential or try again later.',
  ],
  playFailed: [
    '音频已生成，未能自动播放，可使用下方播放控件。',
    '音訊已產生，未能自動播放，可使用下方播放控制。',
    'Audio was generated. Use the playback controls below.',
  ],
  saved: ['已保存', '已儲存', 'Saved'],
  retry: ['重试', '重試', 'Retry'],
} as const
export function voiceServiceCopy(locale: string, key: keyof typeof copy) {
  return copy[key][
    locale === 'zh-CN'
      ? 0
      : locale === 'zh-Hant' || locale === 'zh-TW' || locale === 'zh-HK'
        ? 1
        : 2
  ]
}
