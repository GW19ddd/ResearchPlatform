/**
 * 云端账户客户端（静态演示版）。
 *
 * 演示站点不连接任何外部账户服务：这里只提供与页面相同的调用形状，
 * 云端相关操作统一返回「不可用」错误，本机账户与演示登录不受影响。
 */

export const CLOUD_CONFIG = { mode: 'offline' as const }

const offline = () => ({
  data: null as any,
  error: { kind: 'offline', message: '演示环境不连接云端账户服务，请使用本机账户进入工作台' },
})

export const cloud = {
  auth: {
    async handleWechatWebCallback() {
      return { data: null, error: null }
    },
    async getAccessToken() {
      return ''
    },
    async sendOtp(_input?: any) {
      return offline()
    },
    async verifyOtp(_input?: any) {
      return offline()
    },
    async signInWithPassword(_input?: any) {
      return offline()
    },
    async signInWithOAuth(_input?: any) {
      return offline()
    },
  },
}

/** 微信扫码登录的回跳地址必须是站点根：静态托管没有 history fallback。 */
export function wechatRedirectTo(): string {
  return location.origin
}

export type CloudIdentity = {
  email?: string | null
  phone?: string | null
  name?: string | null
}

/** 从云端错误对象里取一句人话（错误形状是 { kind, message }）。 */
export function cloudErrText(err: unknown): string {
  const e = err as any
  return String(e?.message || e?.error_description || e?.kind || err || '云端登录失败')
}
