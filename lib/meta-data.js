const cds = require("@sap/cds/lib");
const assert = require("node:assert");
const cdsc = require("@sap/cds-compiler/lib/main");
const { compile: openapi } = require("@cap-js/openapi");
const { compile: asyncapi } = require("@cap-js/asyncapi");

const Logger = require("./logger");
const { interopCSN } = require("./interop-csn.js");
const { compileBasePolicy } = require("./base-policy.js");
const { OPENAPI_SERVERS_ANNOTATION } = require("./constants");
const { parseResourceDefinitionUrl } = require("./common/utils");

const COMPILERS = Object.freeze({
    a2a: async function (csn, options) {
        return {
            contentType: "application/json",
            response: await cds.compile(csn).to["a2a"]({ ...options, ...(cds.env.ord?.compileOptions?.a2a || {}) }),
        }
    },
    csn: function (csn, options) {
        return {
            contentType: "application/json",
            response: interopCSN(
                cdsc.for.effective(csn, { beta: { effectiveCsn: true }, effectiveServiceName: options.service }),
            ),
        };
    },
    dcl: function (csn, options, { ordId }) {
        return {
            contentType: "text/plain",
            response: compileBasePolicy(csn, options.service, ordId),
        };
    },
    mcp: async function (csn, options) {
        return {
            contentType: "application/json",
            response: cds.compile(csn).to["mcp"]({ ...options, ...(cds.env.ord?.compileOptions?.mcp || {}) }),
        };
    },
    oas3: function (csn, options) {
        // Check for service-level @OpenAPI.servers annotation
        const originalProtocol = csn?.definitions?.[options.service]?.["@protocol"];
        const servers = csn?.definitions?.[options.service]?.[OPENAPI_SERVERS_ANNOTATION];
        const openapiOptions = { ...options, ...(cds.env?.ord?.compileOptions?.openapi || {}) };

        // Service-level annotation takes precedence over global config
        if (Array.isArray(servers) && servers.length) {
            openapiOptions["openapi:servers"] = JSON.stringify(servers);
        }

        try {
            return {
                contentType: "application/json",
                response: openapi(csn, openapiOptions),
            };
        } finally {
            if (typeof originalProtocol !== "undefined") {
                csn.definitions[options.service]["@protocol"] = originalProtocol;
            } else {
                delete csn?.definitions?.[options.service]?.["@protocol"];
            }
        }
    },
    edmx: function (csn, options) {
        return {
            contentType: "application/xml",
            response: cds.compile(csn).to["edmx"]({ ...options, ...(cds.env?.ord?.compileOptions?.edmx || {}) }),
        };
    },
    graphql: function (csn, options) {
        const { generateSchema4 } = require("@cap-js/graphql/lib/schema");
        const { printSchema, lexicographicSortSchema } = require("graphql");
        const srv = new cds.ApplicationService(options.service, cds.linked(csn));

        return {
            contentType: "text/plain",
            response: printSchema(lexicographicSortSchema(generateSchema4({ [options.service]: srv }))),
        };
    },
    asyncapi2: function (csn, options) {
        return {
            contentType: "application/json",
            response: asyncapi(csn, { ...options, ...(cds.env?.ord?.compileOptions?.asyncapi || {}) }),
        };
    },
});

// Returns a set of service names that are present in the candidates set and are referenced in the CSN.
function missing(csn, candidates) {
    const definitions = Object.keys(csn.definitions);

    return new Set(
        Array.from(candidates.values()) //
            .filter((service) => definitions.some((name) => name.startsWith(`${service}.`))), //
    );
}

// By default, cds.minify does not add services referenced from other services.
// This logic works around that by minifying the model until all such references are retained.
function minify(csn, service) {
    const services = new Set(Object.keys(csn.definitions).filter((name) => csn.definitions[name].kind === "service"));

    let retained = new Set([service]);
    let minified = cds.minify(cds.clone(csn), { services: { test: (s) => retained.has(s) } });
    let pending = missing(minified, services.difference(retained));

    while (pending.size > 0) {
        retained = retained.union(pending);
        minified = cds.minify(cds.clone(csn), { services: { test: (s) => retained.has(s) } });
        pending = missing(minified, services.difference(retained));
    }

    return minified;
}

module.exports = async (url, model = null) => {
    const { ordId, serviceName: name, type } = parseResourceDefinitionUrl(url);

    assert(Object.hasOwn(COMPILERS, type), `Unsupported format: ${type}`);

    try {
        return await COMPILERS[type](
            !model ? cds.services[name]?.model : minify(model, name), //
            { service: name, as: "str", messages: [] }, //
            { ordId }, //
        );
    } catch (error) {
        Logger.error(`Compilation failed for service ${name} (compiler: ${type}) - ${error.message}`);
        throw error;
    }
};
