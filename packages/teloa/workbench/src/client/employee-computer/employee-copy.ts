const copy = {
  computerNameSuffix: ['的云电脑', '的雲端電腦', '’s cloud computer'],
  notIntegrated: ['未接入', '未接入', 'Not connected'],
  computerConnected: ['已连接', '已連接', 'Connected'],
  computerConnecting: ['连接中', '連接中', 'Connecting'],
  computerDisconnected: ['已断开', '已中斷連線', 'Disconnected'],
  computerTemporarilyUnavailable: ['暂不可用', '暫時無法使用', 'Unavailable'],
  previewUnavailable: ['暂无画面', '暫無畫面', 'No preview'],
  desktopImageSuffix: ['桌面画面', '桌面畫面', ' desktop view'],
  desktopFramePending: [
    '设备已连接，等待桌面画面。',
    '裝置已連接，正在等候桌面畫面。',
    'The device is connected. Waiting for a desktop image.',
  ],
  computerConnectingHint: [
    '正在连接设备，桌面画面就绪后会显示在这里。',
    '正在連接裝置，桌面畫面準備好後會顯示在這裡。',
    'Connecting to the device. Its desktop will appear here when ready.',
  ],
  computerDisconnectedHint: [
    '设备已断开，当前没有可查看的桌面画面。',
    '裝置已中斷連線，目前沒有可查看的桌面畫面。',
    'The device is disconnected. No current desktop image is available.',
  ],
  computerUnavailableHint: [
    '暂时无法取得设备状态，请稍后再查看。',
    '暫時無法取得裝置狀態，請稍後再查看。',
    'Device status is temporarily unavailable. Check again later.',
  ],
  controlPending: [
    '当前仅查看设备，接管功能尚未接入',
    '目前僅能查看裝置，接管功能尚未接入',
    'Device viewing only; control is not integrated',
  ],
  employeeDirectory: ['员工目录', '員工目錄', 'Employee directory'],
  employeeDetail: ['员工详情', '員工詳情', 'Employee details'],
  employeeMissing: [
    '该员工已不存在或无法访问。',
    '此員工已不存在或無法存取。',
    'This employee is unavailable or no longer exists.',
  ],
  desktopPending: ['还没有可查看的桌面', '還沒有可查看的桌面', 'No desktop available yet'],
  controlUnavailable: [
    '未连接设备，暂无控制权信息',
    '未連接裝置，暫無控制權資訊',
    'No device connected; control status is unavailable',
  ],
  takeControl: ['申请接管', '申請接管', 'Request control'],
  enlarge: ['在页面中放大', '在頁面中放大', 'Expand in page'],
  restoreLayout: ['恢复页面布局', '還原頁面佈局', 'Restore page layout'],
  popout: ['弹出独立窗口', '彈出獨立視窗', 'Open detached window'],
  chatFailed: [
    '未能打开原会话，请重试。',
    '無法開啟原對話，請重試。',
    'Could not open the original conversation. Try again.',
  ],
  computer: ['云电脑', '雲端電腦', 'Cloud computer'],
  computerUnavailable: [
    '云电脑服务尚未接入，当前无法查看设备状态和画面。',
    '雲端電腦服務尚未接入，目前無法查看裝置狀態和畫面。',
    'Cloud computers are not integrated. Device status and desktop viewing are unavailable.',
  ],
  businessMembership: ['业务范围', '業務範圍', 'Business scopes'],
  chat: ['对话', '對話', 'Chat'],
  email: ['工作邮箱', '工作電郵', 'Work email'],
  emailUnavailable: [
    '工作邮箱服务尚未接入',
    '工作電郵服務尚未接入',
    'Work email is not integrated',
  ],
  mailPending: [
    '接入邮箱服务后，可在这里查看该员工的工作邮箱。',
    '接入電郵服務後，可在這裡查看此員工的工作電郵。',
    'After the email service is connected, the employee’s work email will appear here.',
  ],
} as const
export function employeeCopy(locale: string, key: keyof typeof copy) {
  const index = locale === 'zh-CN' ? 0 : locale.startsWith('zh') ? 1 : 2
  return copy[key][index]
}
