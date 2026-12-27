import {getStore} from '@netlify/blobs';
import {createMultiUserApp} from '../../multi-user-server.mjs';
const site=process.env.WT_SITE_URL||process.env.DEPLOY_PRIME_URL||process.env.URL;
const store={
 async get(...args){return getStore({name:'watchtogether-accounts-v1',consistency:'strong'}).get(...args)},
 async setJSON(...args){return getStore({name:'watchtogether-accounts-v1',consistency:'strong'}).setJSON(...args)},
 async delete(...args){return getStore({name:'watchtogether-accounts-v1',consistency:'strong'}).delete(...args)}
};
export default createMultiUserApp({site,store}).server;
