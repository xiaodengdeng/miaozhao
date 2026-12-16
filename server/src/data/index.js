import * as memoryRepos from './memory/index.js';
import * as mongoRepos from './mongo/index.js';
import { DATA_DRIVER } from './driver.js';

/** 按 DATA_DRIVER 选实现；两个实现导出同名方法，路由层无需感知 */
export const repos = DATA_DRIVER === 'mongo' ? mongoRepos : memoryRepos;
