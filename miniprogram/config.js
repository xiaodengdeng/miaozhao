const DEV_BASE = 'http://127.0.0.1:3010/v1';
const PROD_BASE = 'https://mzapp.peacejoy.top/v1';

// 取不到账号信息（老基础库、工具异常）时按开发版处理，避免开发时误连线上
const readEnvVersion = () => {
  try {
    return wx.getAccountInfoSync().miniProgram.envVersion || 'develop';
  } catch (err) {
    return 'develop';
  }
};

export const ENV_VERSION = readEnvVersion();

// 开发版连本机服务；体验版/正式版走线上域名
export const API_BASE = ENV_VERSION === 'develop' ? DEV_BASE : PROD_BASE;

export const STORAGE_KEYS = {
  pack: 'lc_pack_v1',
  fav: 'lc_fav_v1',
  dones: 'lc_done_v1',
  taste: 'lc_taste_v1',
  guide: 'lc_guide_v1',
  clientId: 'lc_cid_v1',
};
