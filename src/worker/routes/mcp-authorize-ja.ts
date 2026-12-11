import type { AppLocale } from '@shared/types'

export const AUTHORIZATION_LANGUAGE_LINKS: Record<AppLocale, string> = {
  'zh-CN': '中文',
  'en-US': 'English',
  'ja-JP': '日本語',
}

export const JA_AUTHORIZATION_COPY = {
  header: 'MCP',
  authorization: '認可',
  languageNavLabel: '言語',
  mcpClient: 'MCP クライアント',
  accessTitle: (clientName: string) => `${clientName} がアクセスを求めています`,
  signedInAs: 'サインイン中のアカウント：',
  accountOnly: '。このアカウントのノートだけが対象です。',
  permissions: '権限',
  readTitle: 'ノートの読み取りと検索',
  readDetail: '必須です。ツールが選択したノートの内容が、接続された AI クライアントに返されます。',
  readRequiredAria: 'ノートの読み取りと検索は必須の権限です',
  writeTitle: 'ノートライブラリの変更',
  writeDetail: 'ノート、フォルダー、タグ、プロパティ、添付ファイルを変更できるほか、明示的に要求された場合は共有の作成や、設定済みのバックアップの実行も行えます。書き込みには競合の保護と冪等キーが使われます。',
  trashTitle: 'ノートをゴミ箱へ移動',
  trashDetail: '論理削除のみです。MCP からは完全な削除を行えません。',
  privacy: 'プライバシー',
  privacyDetail: (clientName: string) =>
    `Cloudflare は保存時に暗号化されたサービスデータをホストします。ノートの内容は、ツールが読み取ったときにのみ ${clientName} に送信され、その後はそのクライアントのプライバシーポリシーに従います。`,
  cancel: 'キャンセル',
  allowAccess: 'アクセスを許可',
  signInTitle: (clientName: string) => `${clientName} を認可するにはサインインしてください`,
  passwordOnly: 'パスワードは、この Inkstone のデプロイ先にのみ送信されます。',
  inkstoneAccount: 'Inkstone アカウント',
  username: 'ユーザー名',
  password: 'パスワード',
  signInContinue: 'サインインして続行',
  needAccount: 'アカウントがない場合は、まず別のタブで Inkstone を開いてください。',
  signInFailed: 'サインインに失敗しました',
  authorizationFailed: '認可に失敗しました',
  openInkstone: 'Inkstone を開く',
  mcpDisabled: 'MCP は Inkstone の設定で無効になっています。',
  unknownClient: '不明な OAuth クライアントです。',
  sessionExpired: 'Inkstone のセッションの有効期限が切れました。サインインしてもう一度お試しください。',
}
