const { RedisStore: RateLimitRedisStore } = require("rate-limit-redis");
const { rateLimit: expressRateLimit, MemoryStore } = require("express-rate-limit");
const { validationResult } = require("express-validator");
const net = require("node:net");

const { CustomError } = require("../utils");
const query = require("../queries");
const redis = require("../redis");
const env = require("../env");

function error(error, req, res, _next) {
  if (!(error instanceof CustomError)) {
    console.error(error);
  } else if (env.isDev) {
    console.error(error.message);
  }

  const message = error instanceof CustomError ? error.message : "An error occurred.";
  const statusCode = error.statusCode ?? 500;

  if (req.isHTML && req.viewTemplate) {
    res.locals.error = message;
    res.render(req.viewTemplate);
    return;
  }

  if (req.isHTML) {
    res.render("error", {
      message: "An error occurred. Please try again later."
    });
    return;
  }


  return res.status(statusCode).json({ error: message });
};


function verify(req, res, next) {
  const result = validationResult(req);
  if (result.isEmpty()) return next();

  const errors = result.array();
  const error = errors[0].msg;
  
  res.locals.errors = {};
  errors.forEach(e => {
    if (res.locals.errors[e.param]) return;
    res.locals.errors[e.param] = e.msg;
  });

  throw new CustomError(error, 400);
}

function parseQuery(req, res, next) {
  const { admin } = req.user || {};

  if (
    typeof req.query.limit !== "undefined" &&
    typeof req.query.limit !== "string"
  ) {
    return res.status(400).json({ error: "limit query is not valid." });
  }

  if (
    typeof req.query.skip !== "undefined" &&
    typeof req.query.skip !== "string"
  ) {
    return res.status(400).json({ error: "skip query is not valid." });
  }

  if (
    typeof req.query.search !== "undefined" &&
    typeof req.query.search !== "string"
  ) {
    return res.status(400).json({ error: "search query is not valid." });
  }

  const limit = parseInt(req.query.limit) || 10;

  req.context = {
    limit: limit > 50 ? 50 : limit,
    skip: parseInt(req.query.skip) || 0,
  };

  next();
};

function rateLimit(params) {
  if (!env.ENABLE_RATE_LIMIT) {
    return function(req, res, next) {
      return next();
    }
  }
  
  let store = undefined;
  if (env.REDIS_ENABLED) {
    store = new RateLimitRedisStore({
      sendCommand: (...args) => redis.client.call(...args),
    })
  }
  
  return expressRateLimit({
    windowMs: params.window * 1000,
    validate: { trustProxy: false },
    skipSuccessfulRequests: !!params.skipSuccess,
    skipFailedRequests: !!params.skipFailed,
    ...(store && { store }),
    limit: function (req, res) {
      if (params.user && req.user) {
        return params.user;
      }
      return params.limit;
    },
    keyGenerator: function(req, res) {
      return "rl:" + req.method + req.baseUrl + req.path + ":" + req.ip;
    },
    requestWasSuccessful: function(req, res) {
      return !res.locals.error && res.statusCode < 400;
    },
    handler: function (req, res, next, options) {
      throw new CustomError(options.message, options.statusCode);
    },
  });
}

// Rate-limit key for a client IP. IPv4-mapped IPv6 counts as the IPv4 address,
// and IPv6 is grouped by /64, since one subscriber usually holds a whole /64.
function clientIpKey(ip) {
  if (!ip) return "unknown";
  if (ip.startsWith("::ffff:") && net.isIPv4(ip.slice(7))) return ip.slice(7);
  if (!net.isIPv6(ip)) return ip;
  const [head, tail] = ip.split("%")[0].split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(":") : [];
    const restCount = rest.reduce((n, g) => n + (g.includes(".") ? 2 : 1), 0);
    groups.push(...Array(8 - groups.length - restCount).fill("0"), ...rest);
  }
  return groups.slice(0, 4).map(g => parseInt(g, 16).toString(16)).join(":") + "::/64";
}

// Slows down guessing of short codes on GET /:id. Only lookups of codes that
// don't exist count (links.redirect sets res.locals.linkNotFound); every other
// request is uncounted again when its response ends, so real clicks never add
// up. A client with LINK_MISS_LIMIT misses in the window gets 429 for every
// lookup until the window ends: answering real codes would tell a guesser
// which codes exist. Uses Redis when it's enabled, otherwise memory. If the
// store fails, lookups go through.
function linkMissLimit() {
  const limit = env.LINK_MISS_LIMIT;
  const windowMs = env.LINK_MISS_WINDOW_SECONDS * 1000;
  if (!(limit > 0) || !(windowMs > 0)) {
    return function(req, res, next) {
      return next();
    }
  }

  const store = env.REDIS_ENABLED
    ? new RateLimitRedisStore({
        prefix: "rl:link-miss:",
        sendCommand: (...args) => redis.client.call(...args),
      })
    : new MemoryStore();
  store.init({ windowMs });

  const uncount = key => store.decrement(key).catch(error => {
    console.error("link miss limit:", error.message);
  });

  return async function(req, res, next) {
    const key = clientIpKey(req.ip);

    let hits, resetTime;
    try {
      ({ totalHits: hits, resetTime } = await store.increment(key));
    } catch (error) {
      console.error("link miss limit:", error.message);
      return next();
    }

    if (hits > limit) {
      uncount(key);
      const seconds = Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000));
      const message = "Too many requests. Please try again in a few minutes.";
      res.set("Retry-After", String(seconds));
      res.status(429);
      if (req.isHTML) {
        return res.render("error", { title: "Too many requests", message });
      }
      return res.json({ error: message });
    }

    let settled = false;
    function settle() {
      if (settled) return;
      settled = true;
      if (!res.locals.linkNotFound) {
        uncount(key);
      } else if (hits === limit) {
        console.warn(`link miss limit: ${key} made ${limit} misses, lookups get 429 for up to ${env.LINK_MISS_WINDOW_SECONDS}s`);
      }
    }
    res.once("finish", settle);
    res.once("close", settle);

    next();
  }
}

// redirect to create admin page if the kutt instance is ran for the first time
async function adminSetup(req, res, next) {
  const isThereAUser = req.user || (await query.user.findAny());
  if (isThereAUser) {
    next();
    return;
  }

  res.redirect("/create-admin");
}

module.exports = {
  adminSetup,
  clientIpKey,
  error,
  linkMissLimit,
  parseQuery,
  rateLimit,
  verify,
}