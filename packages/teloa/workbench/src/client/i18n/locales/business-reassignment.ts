/** 独立改派界面文案；正式入口与共享词典装配由主控完成。 */
export const BUSINESS_REASSIGNMENT_MESSAGES = {
  zh: {
    title: '改派交办',
    original: '原交办',
    chooseOriginal: '选择原交办',
    newColleague: '新员工',
    chooseColleague: '明确选择新员工',
    prepare: '带入原输入',
    newDaily: '新建日常会话',
    hint: '只准备改派指令。请本人发送，并在原生批准卡中核对后确认。',
    conflict: '当前会话已固定其他员工。请明确新建日常会话后重新选择员工并带入，原稿保留在原会话。',
    carried: '已选原请求',
    busy: '正在核对原输入…',
    prepared: '已带入原输入，请本人发送并核对原生批准卡。',
    failed: '本次带入尚未确认。请保留原输入，核对当前会话、草稿与发送状态后再操作。',
    invalid: '当前业务、会话或固定改派回执不一致，请重新核对。',
    stopSubmitted: '停止请求已提交',
    reconciling: '仍在核对',
    noSuccessor: '尚未创建后继',
    established: '已建立后继',
  },
  en: {
    title: 'Reassign work',
    original: 'Original work request',
    chooseOriginal: 'Choose original work',
    newColleague: 'New employee',
    chooseColleague: 'Choose a new employee explicitly',
    prepare: 'Prepare in conversation input',
    newDaily: 'Create a daily conversation',
    hint: 'Prepare the instruction, send it yourself, then check and confirm the native approval card.',
    conflict:
      'This conversation is fixed to another employee. Create a daily conversation, then choose the employee again. Your draft stays in the original conversation.',
    carried: 'Selected original request',
    busy: 'Checking conversation input…',
    prepared:
      'Prepared in conversation input. Send it yourself and check the native approval card.',
    failed:
      'The insertion is not confirmed. Keep the current input and check the conversation, draft and sending status before continuing.',
    invalid:
      'The business, conversation or fixed reassignment receipt does not match. Check again.',
    stopSubmitted: 'Stop request submitted',
    reconciling: 'Still checking',
    noSuccessor: 'No successor created yet',
    established: 'Successor established',
  },
} as const
