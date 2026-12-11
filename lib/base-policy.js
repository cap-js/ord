const cds = require("@sap/cds");
const { isValidService, isPrimaryDataProductService } = require("./common/utils");

// TODO: finalize the annotation name
const BASE_POLICY_ANNOTATION = "@dataproduct.basepolicy";
const DEFAULT_CONDITION = "IS NOT RESTRICTED";

function _restriction(entry) {
    const { path: elementPath, condition = DEFAULT_CONDITION } = entry.path === undefined ? { path: entry } : entry;
    const pathString = typeof elementPath === "string" ? elementPath : elementPath.ref.join(".");
    const policyCondition = condition.replaceAll('"', "'");

    return `${pathString} ${policyCondition}`;
}

function _policy(policyName, namespace, entries) {
    const resource = `${namespace}.${policyName}`;
    const restrictions = entries.map((entry) => `    ${resource}.${_restriction(entry)}`).join(" AND\n");
    const grant = restrictions ? `GRANT READ ON "${resource}" WHERE\n${restrictions};` : `GRANT READ ON "${resource}";`;

    return `POLICY "${policyName}" {\n  ${grant}\n}\n`;
}

/**
 * Generates the AMS base policy (DCL) for a primary data product service.
 * Policy names are derived from the ordId of the API resource advertising this policy.
 * @param {object} csn The CSN model containing the service
 * @param {string} serviceName The name of the data product service
 * @param {string} ordId The ordId of the API resource the policy belongs to
 * @returns {string} The DCL content
 */
function compileBasePolicy(csn, serviceName, ordId) {
    const service = cds.linked(csn).definitions[serviceName];

    if (!service || !isValidService(service) || !isPrimaryDataProductService(service)) {
        throw new Error(`Service '${serviceName}' is not a primary data product service`);
    }

    if (!ordId) {
        throw new Error(
            `Missing API resource ordId in resource definition URL for base policy of service '${serviceName}'`,
        );
    }

    const [namespace, resourceType, name, majorVersion, ...rest] = ordId.split(":");
    if (resourceType !== "apiResource" || !majorVersion || rest.length) {
        throw new Error(`Invalid API resource ordId '${ordId}' for base policy of service '${serviceName}'`);
    }

    return Object.entries(service.entities ?? {})
        .map(([entityName, entity]) =>
            _policy(`${name}.${majorVersion}.${entityName}`, namespace, entity[BASE_POLICY_ANNOTATION] ?? []),
        )
        .join("\n");
}

module.exports = { compileBasePolicy };
