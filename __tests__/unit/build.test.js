const fs = require("fs");

const index = require("../../lib/index");
const { BUILD_DEFAULT_PATH, DOCUMENT_PERSPECTIVES } = require("../../lib/constants");

// Setup cds.build.Plugin mock BEFORE requiring build.js
const cds = require("@sap/cds");
cds.build = cds.build || {};
cds.build.Plugin = class {
    constructor() {
        this.task = {
            dest: undefined,
            src: null,
        };
    }
    write() {
        return {
            to: () => {
                return Promise.resolve();
            },
        };
    }
    async model() {
        return Promise.resolve({});
    }
};

// Now require the build plugin after the mock is set up
const OrdBuildPlugin = require("../../lib/build/ord-builder");
const StandardBuilder = require("../../lib/build/standard-builder");
const compileMetadata = require("../../lib/meta-data");

jest.mock("../../lib/index", () => {
    return {
        ord: jest.fn(() => {
            return {
                apiResources: [
                    {
                        ordId: "sap.sm:apiResource:SupplierService:v1",
                        resourceDefinitions: [
                            {
                                url: "https://example.com/resource1",
                            },
                            {
                                url: "https://example.com/resource2",
                            },
                        ],
                    },
                ],
                eventResources: [
                    {
                        ordId: "sap.sm:eventResource:SupplierService:v1",
                        resourceDefinitions: [
                            {
                                url: "https://example.com/event1",
                            },
                            {
                                url: "https://example.com/event2",
                            },
                        ],
                    },
                ],
            };
        }),
        getMetadata: jest.fn((url) => {
            return new Promise((resolve) => {
                resolve({
                    _: {},
                    response: `Metadata for ${url}`,
                });
            });
        }),
    };
});

jest.mock("cli-progress", () => {
    return {
        SingleBar: class {
            constructor() {}
            start() {}
            update() {}
            stop() {}
        },
    };
});

describe("Build", () => {
    beforeAll(() => {
        process.env.DEBUG = "true";
        cds.env.ord = { describedSystemVersion: { version: "0.0.1" } };
    });

    afterEach(() => {
        jest.clearAllMocks();
        jest.restoreAllMocks();

        delete cds.env.protocols?.graphql;
        delete cds.env.ord.customOrdContentFile;
        delete cds.env.plugins?.["@cap-js/graphql"];
    });

    describe("GraphQL protocol restoration during cds build", () => {
        it("should restore graphql protocol when plugin is installed but protocol is missing", async () => {
            cds.env.plugins = { "@cap-js/graphql": { impl: "@cap-js/graphql/cds-plugin.js" } };
            cds.env.protocols = cds.env.protocols || {};
            delete cds.env.protocols.graphql;

            jest.spyOn(OrdBuildPlugin.prototype, "_generateResourcesFiles").mockImplementation(() => {});

            const buildClass = new OrdBuildPlugin();
            await buildClass.build();

            expect(cds.env.protocols.graphql).toEqual({ path: "/graphql", impl: "@cap-js/graphql" });
        });

        it("should not overwrite graphql protocol when already registered", async () => {
            cds.env.plugins = { "@cap-js/graphql": { impl: "@cap-js/graphql/cds-plugin.js" } };
            cds.env.protocols = cds.env.protocols || {};
            cds.env.protocols.graphql = { path: "/custom-graphql", impl: "@cap-js/graphql" };

            jest.spyOn(OrdBuildPlugin.prototype, "_generateResourcesFiles").mockImplementation(() => {});

            const buildClass = new OrdBuildPlugin();
            await buildClass.build();

            expect(cds.env.protocols.graphql.path).toBe("/custom-graphql");
        });

        it("should not restore graphql protocol when plugin is not installed", async () => {
            cds.env.plugins = {};
            cds.env.protocols = cds.env.protocols || {};
            delete cds.env.protocols.graphql;

            jest.spyOn(OrdBuildPlugin.prototype, "_generateResourcesFiles").mockImplementation(() => {});

            const buildClass = new OrdBuildPlugin();
            await buildClass.build();

            expect(cds.env.protocols.graphql).toBeUndefined();
        });
    });

    it("should create an instance of OrdBuildPlugin", () => {
        const buildClass = new OrdBuildPlugin();
        expect(buildClass).toBeInstanceOf(OrdBuildPlugin);
    });

    it("should set the task destination to gen/ord", () => {
        const buildClass = new OrdBuildPlugin();
        const customDest = "test";
        buildClass.task.dest = customDest;
        buildClass.init();
        expect(buildClass.task.dest).toBe(customDest);
    });

    it("should set the task destination with custom dest", () => {
        const buildClass = new OrdBuildPlugin();
        buildClass.init();
        expect(buildClass.task.dest).toBe(cds.utils.path.join(cds.root, BUILD_DEFAULT_PATH));
    });

    it("should write the ord document and resources files", async () => {
        const invocations = [];
        const buildClass = new OrdBuildPlugin();

        jest.spyOn(console, "log").mockImplementation(() => {});
        jest.spyOn(OrdBuildPlugin.prototype, "_generateResourcesFiles").mockImplementation(async (model) => {
            const document = index.ord(model);

            await Promise.all(
                [...(document.apiResources ?? []), ...(document.eventResources ?? [])].flatMap(
                    ({ ordId, resourceDefinitions }) =>
                        resourceDefinitions
                            .map(({ url }) => [
                                url.split("/").pop(),
                                cds.utils.path.join(cds.root, BUILD_DEFAULT_PATH, ordId),
                            ])
                            .map(async ([file, path]) =>
                                Promise.resolve(invocations.push(`Writing ${file} to ${path}`)),
                            ),
                ),
            );
        });

        expect((await buildClass.build()).length).toEqual(2);
        expect(buildClass._generateResourcesFiles).toHaveBeenCalledTimes(1);
        expect(invocations.length).toEqual(4);
    });

    it("should not generate resource files for API resources from a custom ORD extension", async () => {
        cds.env.ord.customOrdContentFile = "__tests__/unit/utils/custom-api-resource.ord.json";
        index.ord.mockImplementation((model, extensions = []) => {
            if (!extensions.length) return { apiResources: [] };

            return { apiResources: extensions.flatMap(({ apiResources }) => apiResources ?? []) };
        });

        const buildClass = new OrdBuildPlugin();
        const createWorkerPool = jest.spyOn(buildClass, "_createWorkerPool");

        await expect(buildClass.build()).resolves.toHaveLength(2);
        expect(index.ord).toHaveBeenNthCalledWith(1, {});
        expect(index.ord).toHaveBeenNthCalledWith(2, {}, [
            expect.objectContaining(JSON.parse(fs.readFileSync(cds.env.ord.customOrdContentFile, "utf-8"))),
        ]);
        expect(createWorkerPool).not.toHaveBeenCalled();
    });

    it("should not generate resource files for event resources from a custom ORD extension", async () => {
        cds.env.ord.customOrdContentFile = "__tests__/unit/utils/custom-event-resource.ord.json";
        index.ord.mockImplementation((model, extensions = []) => {
            if (!extensions.length) return { eventResources: [] };

            return { eventResources: extensions.flatMap(({ eventResources }) => eventResources ?? []) };
        });

        const buildClass = new OrdBuildPlugin();
        const createWorkerPool = jest.spyOn(buildClass, "_createWorkerPool");

        await expect(buildClass.build()).resolves.toHaveLength(2);
        expect(index.ord).toHaveBeenNthCalledWith(1, {});
        expect(index.ord).toHaveBeenNthCalledWith(2, {}, [
            expect.objectContaining(JSON.parse(fs.readFileSync(cds.env.ord.customOrdContentFile, "utf-8"))),
        ]);
        expect(createWorkerPool).not.toHaveBeenCalled();
    });

    it("should not write resources files when eventResources is empty", async () => {
        jest.spyOn(console, "log").mockImplementation(() => {});
        jest.spyOn(index, "ord").mockReturnValue({
            apiResources: [
                {
                    ordId: "sap.sm:apiResource:SupplierService:v1",
                    resourceDefinitions: [{ url: "https://example.com/resource1" }],
                },
            ],
        });
        jest.spyOn(OrdBuildPlugin.prototype, "_generateResourcesFiles").mockImplementation(async (model) => {
            const document = index.ord(model);

            await Promise.all(
                [...(document.apiResources ?? []), ...(document.eventResources ?? [])].flatMap(
                    ({ ordId, resourceDefinitions }) =>
                        resourceDefinitions.map(({ url }) =>
                            Promise.resolve(
                                `Writing ${url.split("/").pop()} to ${cds.utils.path.join(cds.root, BUILD_DEFAULT_PATH, ordId)}`,
                            ),
                        ),
                ),
            );
        });

        const buildClass = new OrdBuildPlugin();
        await buildClass.build();

        expect(buildClass._generateResourcesFiles).toHaveBeenCalledTimes(1);
    });

    it.each(["standard", "static-content"])(
        "should write the base policy next to the CSN of each data product during a %s build",
        async (strategy) => {
            const previousCli = cds.cli;
            const previousOrd = cds.env.ord;
            const model = cds.linked(
                cds.compile(`
                    namespace catalog;

                    @data.product
                    @ORD.Extensions: { ordId: 'ns:apiResource:Renamed:v3', version: '3.2.1' }
                    service Sales.v3 {
                        @dataproduct.basepolicy: [
                            (id),
                            { path: (to_Customer.id), condition: 'IS NOT NULL' },
                            'customer.id',
                            { path: 'customer.region', condition: '= "EU"' },
                            { path: 'customer.country', condition: '= $user.country' }
                        ]
                        entity Books { key id: Integer; to_Customer: Association to Customers; }
                        entity Customers { key id: Integer; }
                    }

                    @DataIntegration.dataProduct.type: 'primary'
                    service Stock.v2 { entity Items { key id: Integer; } }

                    service Ordinary { entity Things { key id: Integer; } }

                    @data.product
                    @DataIntegration.dataProduct.type: 'secondary'
                    service Secondary { entity Things { key id: Integer; } }

                    @data.product
                    @cds.external
                    service External { entity Things { key id: Integer; } }
                `),
            );
            const writes = new Map();
            const buildClass = new OrdBuildPlugin();

            cds.cli = { options: { taskOptions: { strategy } } };
            cds.env.ord = { ...previousOrd, namespace: "ns", internalNamespace: "catalog" };
            index.ord.mockImplementation(jest.requireActual("../../lib/index").ord);
            jest.spyOn(buildClass, "model").mockResolvedValue(model);
            jest.spyOn(buildClass, "write").mockImplementation((content) => ({
                to: async (destination) => writes.set(destination, content),
            }));
            jest.spyOn(buildClass, "_createWorkerPool").mockReturnValue({
                run: jest.fn(({ url }) =>
                    url.endsWith(".dcl")
                        ? compileMetadata(url, model).then(({ response }) => response)
                        : Promise.resolve({}),
                ),
                close: jest.fn().mockResolvedValue(),
            });
            jest.spyOn(buildClass, "_createProgressBar").mockReturnValue({
                start: jest.fn(),
                increment: jest.fn(),
                stop: jest.fn(),
            });

            try {
                await buildClass.build();

                const base = strategy === "standard" ? "." : "ns";
                const policyFiles = [...writes.keys()].filter((destination) => destination.endsWith(".dcl"));
                expect(policyFiles).toEqual([
                    cds.utils.path.join(base, "ns_apiResource_Renamed_v3", "catalog.Sales.v3.dcl"),
                    cds.utils.path.join(base, "ns_apiResource_Stock_v2", "catalog.Stock.v2.dcl"),
                ]);
                expect(writes.get(policyFiles[0])).toBe(
                    [
                        'POLICY "Renamed.v3.Books" {',
                        '  GRANT READ ON "ns.Renamed.v3.Books" WHERE',
                        "    ns.Renamed.v3.Books.id IS NOT RESTRICTED AND",
                        "    ns.Renamed.v3.Books.to_Customer.id IS NOT NULL AND",
                        "    ns.Renamed.v3.Books.customer.id IS NOT RESTRICTED AND",
                        "    ns.Renamed.v3.Books.customer.region = 'EU' AND",
                        "    ns.Renamed.v3.Books.customer.country = $user.country;",
                        "}",
                        "",
                        'POLICY "Renamed.v3.Customers" {',
                        '  GRANT READ ON "ns.Renamed.v3.Customers";',
                        "}",
                        "",
                    ].join("\n"),
                );
                expect(writes.get(policyFiles[1])).toBe(
                    'POLICY "Stock.v2.Items" {\n  GRANT READ ON "ns.Stock.v2.Items";\n}\n',
                );
            } finally {
                cds.cli = previousCli;
                cds.env.ord = previousOrd;
            }
        },
    );

    it("should throw error when metadata compilation fails", async () => {
        const buildClass = new OrdBuildPlugin();
        jest.spyOn(OrdBuildPlugin.prototype, "_createWorkerPool").mockImplementation(() => {
            return new (class {
                close() {}
                run() {
                    return Promise.reject(new Error());
                }
            })();
        });

        const resources = [
            {
                ordId: "sap.sm:apiResource:SupplierService:v1",
                resourceDefinitions: [
                    {
                        url: "https://example.com/resource1",
                    },
                ],
            },
        ];

        await expect(buildClass._generateResourcesFiles({}, { apiResources: resources }, ".")).rejects.toThrow();
    });

    it("should update resource URLs with relative paths and without colons", () => {
        const buildClass = new StandardBuilder(new OrdBuildPlugin());
        const ordDocument = {
            apiResources: [
                {
                    ordId: "customer.sample:apiResource:ProcessorService:v1",
                    resourceDefinitions: [
                        { url: "/ord/v1/customer.sample:apiResource:ProcessorService:v1/ProcessorService.oas3.json" },
                        { url: "/ord/v1/customer.sample:apiResource:ProcessorService:v2/ProcessorService.oas3.json" },
                    ],
                },
            ],
            eventResources: [
                {
                    ordId: "customer.sample:eventResource:ProcessorService:v1",
                    resourceDefinitions: [
                        {
                            url: "/ord/v1/customer.sample:eventResource:ProcessorService:v1/ProcessorService.asyncapi2.json",
                        },
                        {
                            url: "/ord/v1/customer.sample:eventResource:ProcessorService:v2/ProcessorService.asyncapi2.json",
                        },
                    ],
                },
            ],
        };

        const updatedOrdDocument = buildClass._postProcess(ordDocument);

        expect(updatedOrdDocument.perspective).toBe(DOCUMENT_PERSPECTIVES.SystemVersion);
        expect(updatedOrdDocument.describedSystemVersion).toEqual({ version: "0.0.1" });
        expect(updatedOrdDocument.apiResources[0].resourceDefinitions[0].url).toBe(
            "customer.sample_apiResource_ProcessorService_v1/ProcessorService.oas3.json",
        );
        expect(updatedOrdDocument.eventResources[0].resourceDefinitions[0].url).toBe(
            "customer.sample_eventResource_ProcessorService_v1/ProcessorService.asyncapi2.json",
        );
    });
});
