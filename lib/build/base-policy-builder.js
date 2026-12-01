const path = require("path");

const Configuration = require("../configuration");
const { createAPIResourceTemplate } = require("../templates/api-resource");
const { isValidService, isPrimaryDataProductService } = require("../common/utils");

// TODO: finalize the annotation name
const BASE_POLICY_ANNOTATION = "@dataproduct.basepolicy";
const DEFAULT_CONDITION = "IS NOT RESTRICTED";
const POLICIES_DIRECTORY = "policies";

module.exports = class BasePolicyBuilder {
    constructor(plugin) {
        this.plugin = plugin;
    }

    async build(model, base) {
        return Promise.all(
            this._dataProducts(model).map(({ service, dataProduct }) =>
                this.plugin
                    .write(this._generate(service, dataProduct))
                    .to(path.join(base, POLICIES_DIRECTORY, this._fileName(dataProduct))),
            ),
        );
    }

    _dataProducts(model) {
        const appConfig = new Configuration(model);

        return Object.values(appConfig.csn.definitions)
            .filter((definition) => isValidService(definition) && isPrimaryDataProductService(definition))
            .flatMap((service) =>
                createAPIResourceTemplate(service, appConfig).map((dataProduct) => ({ service, dataProduct })),
            );
    }

    _fileName({ ordId, version }) {
        const [namespace, _resourceType, name] = ordId.split(":");

        return `${namespace}.${name}.${version}.dcl`;
    }

    _generate(service, { ordId }) {
        const [namespace, _resourceType, name, majorVersion] = ordId.split(":");

        return Object.entries(service.entities ?? {})
            .map(([entityName, entity]) =>
                this._policy(`${name}.${majorVersion}.${entityName}`, namespace, entity[BASE_POLICY_ANNOTATION] ?? []),
            )
            .join("\n");
    }

    _policy(policyName, namespace, entries) {
        const resource = `${namespace}.${policyName}`;
        const restrictions = entries.map((entry) => `    ${resource}.${this._restriction(entry)}`).join(" AND\n");
        const grant = restrictions
            ? `GRANT READ ON "${resource}" WHERE\n${restrictions};`
            : `GRANT READ ON "${resource}";`;

        return `POLICY "${policyName}" {\n  ${grant}\n}\n`;
    }

    _restriction(entry) {
        const { path: elementPath, condition = DEFAULT_CONDITION } = entry.path === undefined ? { path: entry } : entry;
        const pathString = typeof elementPath === "string" ? elementPath : elementPath.ref.join(".");
        const policyCondition = condition.replaceAll('"', "'");

        return `${pathString} ${policyCondition}`;
    }
};
