/**
 * 腾讯云 COS 工具（粮仓专用）
 * 与 GraceProject 同账号同桶，但所有文件只落在 liangcang/ 前缀下，实现项目隔离：
 *  - STS 临时密钥的 policy 资源限定为 liangcang/*，即使密钥泄露也只能写本目录
 *  - 前端浏览器直传（分片），服务端只下发凭证与校验结果，媒体流量不经过本服务
 * 配置从环境变量读取（TENCENT_*），未配置时上传功能自动禁用（接口返回明确错误）。
 */
import COS from 'cos-nodejs-sdk-v5';
import STS from 'qcloud-cos-sts';
import path from 'node:path';

const PREFIX = 'liangcang';

/** 读取并规范化 COS 配置 */
function loadConfig() {
  const bucket = process.env.TENCENT_BUCKET || '';
  const region = process.env.TENCENT_REGION || 'ap-guangzhou';
  const domain = process.env.TENCENT_DOMAIN
    ? String(process.env.TENCENT_DOMAIN).replace(/\/+$/, '')
    : '';
  return {
    secretId: process.env.TENCENT_SECRET_ID || '',
    secretKey: process.env.TENCENT_SECRET_KEY || '',
    bucket,
    region,
    domain: domain || (bucket ? `https://${bucket}.cos.${region}.myqcloud.com` : ''),
  };
}

/** COS 配置是否完整（完整才开放上传能力） */
export function isCosConfigured() {
  const c = loadConfig();
  return Boolean(c.secretId && c.secretKey && c.bucket);
}

/** 生成文件 key：liangcang/<subdir>/<日期>/<时间戳-随机>.<ext> */
export function generateCosKey(originalName, subdir = 'media') {
  const ext = path.extname(originalName || '').toLowerCase() || '.bin';
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const random = Math.random().toString(36).slice(2, 10);
  return `${PREFIX}/${subdir}/${dateStr}/${Date.now()}-${random}${ext}`;
}

/** 拼接文件访问 URL（优先 CDN 域名） */
export function getCosFileUrl(key) {
  const c = loadConfig();
  return `${c.domain}/${key}`;
}

/** key 是否属于本项目的 liangcang/ 前缀（防止跨目录读写） */
export function isOwnKey(key) {
  return typeof key === 'string' && key.startsWith(`${PREFIX}/`) && !key.includes('..');
}

/**
 * 下发前端直传凭证（STS 临时密钥 + 生成的 key）
 * @param {string} fileName 原始文件名（用于扩展名）
 * @param {'audio'|'video'|'image'} type 媒体类型（决定子目录）
 * @returns {Promise<{credentials:Object, bucket:string, region:string, key:string, fileUrl:string, domain:string}>}
 */
export function getUploadCredentials(fileName, type = 'media') {
  const c = loadConfig();
  if (!isCosConfigured()) {
    const err = new Error('对象存储未配置：请在 server/.env 填写 TENCENT_* 配置');
    err.code = 'COS_NOT_CONFIGURED';
    throw err;
  }
  const key = generateCosKey(fileName, type);
  // 从 bucket 名提取 appid（格式 bucket-name-appid）
  const appId = c.bucket.slice(c.bucket.lastIndexOf('-') + 1);
  // policy 只允许写/读 liangcang/ 前缀，项目间强隔离
  const policy = {
    version: '2.0',
    statement: [
      {
        action: [
          'name/cos:PutObject',
          'name/cos:PostObject',
          'name/cos:InitiateMultipartUpload',
          'name/cos:ListMultipartUploads',
          'name/cos:ListParts',
          'name/cos:UploadPart',
          'name/cos:CompleteMultipartUpload',
          'name/cos:AbortMultipartUpload',
          'name/cos:HeadObject',
        ],
        effect: 'allow',
        resource: [`qcs::cos:${c.region}:uid/${appId}:${c.bucket}/${PREFIX}/*`],
      },
    ],
  };
  return new Promise((resolve, reject) => {
    STS.getCredential(
      {
        secretId: c.secretId,
        secretKey: c.secretKey,
        durationSeconds: 1800,
        policy,
      },
      (err, credential) => {
        if (err) return reject(err);
        resolve({
          credentials: {
            tmpSecretId: credential.credentials.tmpSecretId,
            tmpSecretKey: credential.credentials.tmpSecretKey,
            sessionToken: credential.credentials.sessionToken,
            expiredTime: credential.expiredTime,
          },
          bucket: c.bucket,
          region: c.region,
          domain: c.domain,
          key,
          fileUrl: getCosFileUrl(key),
        });
      },
    );
  });
}

/** HEAD 校验文件是否已成功直传（返回大小；不存在抛错） */
export function headCosObject(key) {
  const c = loadConfig();
  const cos = new COS({ SecretId: c.secretId, SecretKey: c.secretKey });
  return new Promise((resolve, reject) => {
    cos.headObject(
      { Bucket: c.bucket, Region: c.region, Key: key },
      (err, data) => {
        if (err) return reject(err);
        // SDK 版本差异：http 头可能在 data.headers 或 data 顶层（大小写不一）
        const headers = data.headers ?? data;
        const size = Number(
          headers['content-length'] ?? headers['Content-Length'] ?? data.ContentLength ?? 0,
        );
        resolve({
          key,
          size,
          url: getCosFileUrl(key),
        });
      },
    );
  });
}

/** 服务端上传 Buffer（冒烟验证用） */
export function putCosBuffer(buffer, key, contentType) {
  const c = loadConfig();
  const cos = new COS({ SecretId: c.secretId, SecretKey: c.secretKey });
  return new Promise((resolve, reject) => {
    cos.putObject(
      { Bucket: c.bucket, Region: c.region, Key: key, Body: buffer, ContentType: contentType },
      (err) => {
        if (err) return reject(err);
        resolve({ key, url: getCosFileUrl(key) });
      },
    );
  });
}
