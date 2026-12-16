// Cloudflare Pages front for the facilitator Worker. A Worker can only use a domain
// whose zone is in its own account; a Pages project can take a subdomain from any
// zone through a CNAME. It passes every request on unchanged and holds no key.
export default {
  fetch: (request, env) => env.FACILITATOR_WORKER.fetch(request),
};
