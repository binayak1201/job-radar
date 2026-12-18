// Rebuilds the JobRadar site on Cloudflare Pages twice a day by calling the project's deploy hook.
// The hook URL is a secret: set it with `npx wrangler secret put DEPLOY_HOOK` (never commit it).
export default {
  async scheduled(event, env, ctx) {
    const res = await fetch(env.DEPLOY_HOOK, { method: "POST" });
    if (!res.ok) throw new Error(`Deploy hook returned ${res.status}`);
  },
};
