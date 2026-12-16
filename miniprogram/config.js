const DEV_BASE = 'http://127.0.0.1:3010/v1';
const PROD_BASE = 'https://mzapp.peacejoy.top/v1';

// 开发版连本机服务；体验版/正式版走线上域名
const resolveBase = () => {
  try {
    const { envVersion } = wx.getAccountInfoSync().miniProgram;
    return envVersion === 'develop' ? PROD_BASE : PROD_BASE;
  } catch (err) {
    return DEV_BASE;
  }
};

export const API_BASE = resolveBase();

export const STORAGE_KEYS = {
  pack: 'lc_pack_v1',
  fav: 'lc_fav_v1',
  dones: 'lc_done_v1',
  taste: 'lc_taste_v1',
  guide: 'lc_guide_v1',
  clientId: 'lc_cid_v1',
};
