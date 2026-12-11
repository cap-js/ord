const cds = require("@sap/cds");
const path = require("path");

describe("Tests for ORD document generated out of mocked csn files", () => {
    let ord;

    beforeAll(() => {
        cds.root = path.join(__dirname, "../bookshop");

        // Initialize authentication configuration for tests
        const authentication = require("../../lib/auth/authentication");
        const { mockCreateAuthConfig } = require("./utils/test-helpers");

        // Mock the createAuthConfig to return a default open configuration
        mockCreateAuthConfig(authentication);

        jest.spyOn(require("../../lib/common/utils"), "getRFC3339Date").mockReturnValue("2024-11-04T14:33:25+01:00");
        ord = require("../../lib/ord");
    });

    beforeEach(() => {
        cds.env.ord = {
            namespace: "sap.test.cdsrc.sample",
            openResourceDiscovery: "1.10",
            description: "this is my custom description",
            policyLevels: ["sap:core:v1"],
        };
    });

    afterAll(() => {
        jest.restoreAllMocks();
    });

    describe("Tests for ORD document when .cdsrc.json has no `ord` property", () => {
        test("Successfully create ORD Documents with no `ord` in .cdsrc.json", () => {
            cds.env = {};
            const csn = require("../__mocks__/publicResourcesCsn.json");
            const document = ord(csn);
            expect(document).toMatchSnapshot();
        });
    });

    describe("Tests for ORD document when there no events or entities in service definitions", () => {
        test("Successfully create ORD Document: no exposedEntityTypes field in apiResource", () => {
            cds.env = {};
            const csn = require("../__mocks__/noEntitiesInServiceDefinitionCsn.json");
            const document = ord(csn);

            expect(document.apiResources).toHaveLength(1);
            expect(document.eventResources).toHaveLength(1);
            expect(document.eventResources[0].ordId).toEqual(expect.stringContaining("EbMtEmitter"));
            expect(document).toMatchSnapshot();
        });
    });

    describe("Tests for ORD document checking if entityTypes and exposedEntityTypes are generated correctly", () => {
        test("Successfully create ORD Document: entityTypes with local entities and exposedEntityTypes containing referenced entities", () => {
            cds.env.ord.policyLevels = ["none"];
            const csn = require("../__mocks__/localAndNonODMReferencedEntitiesCsn.json");
            const document = ord(csn);

            expect(document.entityTypes).toHaveLength(2);
            expect(document.entityTypes[0]).toMatchObject({
                ordId: "sap.sm:entityType:SomeAribaDummyEntity:v1",
                partOfPackage: "sap.test.cdsrc.sample:package:capirebookshopordsample:v1", //for customer, no package by type
            });
            expect(document.entityTypes[1]).toMatchObject({
                ordId: "sap.sm:entityType:CustomizedSomeOtherAribaEntity:v1",
                partOfPackage: "sap.test.cdsrc.sample:package:capirebookshopordsample:v1", //for customer, no package by type
            });
            expect(document.entityTypes[0].ordId).toEqual("sap.sm:entityType:SomeAribaDummyEntity:v1");
            expect(document.entityTypes[0].level).toEqual("aggregate");
            expect(document.apiResources[0].exposedEntityTypes).toEqual(
                expect.arrayContaining([
                    { ordId: "sap.odm:entityType:SomeODMEntity:v1" },
                    { ordId: "sap.sm:entityType:SomeAribaDummyEntity:v1" },
                    { ordId: "sap.odm:entityType:SomeOtherAribaEntity:v1" },
                    { ordId: "sap.sm:entityType:CustomizedSomeOtherAribaEntity:v1" },
                ]),
            );
        });
    });

    describe("Tests for ORD document when all the resources are private", () => {
        test("All services are private: Successfully create ORD Documents without packages, empty apiResources and eventResources lists", () => {
            const csn = require("../__mocks__/privateResourcesCsn.json");
            const document = ord(csn);

            expect(document.packages).toBeUndefined();
            expect(document.apiResources).toBeUndefined();
            expect(document.eventResources).toBeUndefined();
        });
    });

    describe("Tests for ORD document when all the resources are internal", () => {
        test("All services are internal: Successfully create ORD Documents with packages, apiResources and eventResources lists", () => {
            const csn = require("../__mocks__/internalResourcesCsn.json");
            const document = ord(csn);

            expect(document.packages).toBeDefined();
            expect(document.apiResources).toBeDefined();
            expect(document.eventResources).toBeDefined();
        });
    });

    describe("Tests for ORD document when there no events or entities in service definitions", () => {
        test("Successfully create ORD Documents: no Catalog service in apiResource; no Admin service in eventResources", () => {
            const csn = require("../__mocks__/noApisCsn.json");
            const document = ord(csn);

            expect(document.apiResources).toBeUndefined();
            expect(document.eventResources).toBeUndefined();
        });

        test("Successfully create ORD Documents: no eventResources", () => {
            const csn = require("../__mocks__/csnWithoutEvents.json");
            const document = ord(csn);

            expect(document.apiResources).toHaveLength(1);
            expect(document.eventResources).toBeUndefined();
            expect(document.apiResources[0].ordId).toEqual(expect.stringContaining("LocalService"));
        });

        test("Should generate eventResource if the service contains", () => {
            const csn = require("../__mocks__/csnWithOneEvent.json");
            const document = ord(csn);

            expect(document.apiResources).toHaveLength(2);
            expect(document.eventResources).toHaveLength(1);
            expect(document.apiResources[0].ordId).toEqual(expect.stringContaining("LocalService"));
        });
    });

    describe("Tests for ORD document when service is annotated as a primary Data Product`", () => {
        test("Successfully create ORD Documents: ", () => {
            const csn = require("../__mocks__/dataProductCsn.json");
            const document = ord(csn);

            expect(document.apiResources).toHaveLength(1);
            const dataProductApiResources = document.apiResources.filter(
                (resource) => resource.apiProtocol === "sap.dp:data-subscription-api:v1",
            );
            expect(dataProductApiResources).toHaveLength(1);
            expect(dataProductApiResources[0].resourceDefinitions).toHaveLength(2);
            expect(dataProductApiResources[0].resourceDefinitions[0].type).toEqual("sap-csn-interop-effective-v1");
            expect(dataProductApiResources[0].resourceDefinitions[1].type).toEqual("sap:ams-policy:v1");
            expect(dataProductApiResources[0].partOfPackage).toEqual(
                "sap.test.cdsrc.sample:package:capirebookshopordsample-api-internal:v1",
            );
        });

        test("Should not generate duplicate apiResources when the servie is annotated as primary data product ", () => {
            const csn = require("../__mocks__/dataProductCsn.json");
            const document = ord(csn);
            expect(document.apiResources).toHaveLength(1);
        });
    });

    describe("Tests for ORD document when service is annotated with @agent", () => {
        beforeEach(() => {
            cds.service.protocols["agent"] = { path: "/a2a", impl: "@cap-js/agents" };
        });

        afterEach(() => {
            delete cds.service.protocols["agent"];
        });

        test("Successfully creates ORD document with agents array", () => {
            const csn = require("../__mocks__/agentCsn.json");
            const document = ord(csn);

            expect(document.agents).toEqual([
                expect.objectContaining({
                    ordId: "sap.test.cdsrc.sample:agent:sap.capire.incidents.LocalService:v1",
                    title: "Local Agent Service",
                    description: "An AI agent for incident management",
                    releaseStatus: "active",
                    partOfPackage: "sap.test.cdsrc.sample:package:capirebookshopordsample-api:v1",
                    exposedApiResources: [
                        {
                            ordId: "sap.test.cdsrc.sample:apiResource:sap.capire.incidents.LocalService:v1",
                        },
                    ],
                }),
            ]);
        });

        test("Agent references the generated A2A API resource", () => {
            const csn = require("../__mocks__/agentCsn.json");
            const document = ord(csn);

            expect(document.apiResources).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        ordId: document.agents[0].exposedApiResources[0].ordId,
                        apiProtocol: "a2a",
                    }),
                ]),
            );
        });

        test("Creates a2a API resource entry for agent service", () => {
            const csn = require("../__mocks__/agentCsn.json");
            const document = ord(csn);

            const a2aResources = document.apiResources.filter((r) => r.apiProtocol === "a2a");
            expect(a2aResources).toHaveLength(1);
            expect(a2aResources[0]).toMatchObject({
                ordId: "sap.test.cdsrc.sample:apiResource:sap.capire.incidents.LocalService:v1",
                releaseStatus: "active",
                entryPoints: ["/a2a/local-service"],
                resourceDefinitions: [
                    {
                        type: "a2a-agent-card",
                        mediaType: "application/json",
                        url: "/ord/v1/sap.test.cdsrc.sample:apiResource:sap.capire.incidents.LocalService:v1/sap.capire.incidents.LocalService.a2a.json",
                    },
                ],
            });
        });

        test("Creates an A2A resource definition with the default path when @path is absent", () => {
            const csn = {
                namespace: "",
                definitions: {
                    NoPathService: { kind: "service", "@agent": true },
                },
                meta: { creator: "test" },
                $version: "2.0",
            };
            const document = ord(csn);

            const a2aResources = document.apiResources.filter((r) => r.apiProtocol === "a2a");
            expect(a2aResources).toHaveLength(1);
            expect(a2aResources[0]).toMatchObject({
                entryPoints: ["/a2a/no-path"],
                resourceDefinitions: [
                    {
                        type: "a2a-agent-card",
                        mediaType: "application/json",
                        url: `/ord/v1/${a2aResources[0].ordId}/NoPathService.a2a.json`,
                    },
                ],
            });
        });

        test("Does not include agents array when no service is annotated with @agent", () => {
            const csn = require("../__mocks__/publicResourcesCsn.json");
            const document = ord(csn);

            expect(document.agents).toBeUndefined();
        });
    });

    describe("Tests for ORD document when service is annotated with @data.product", () => {
        test("Successfully create ORD Documents with @data.product annotation", () => {
            const csn = require("../__mocks__/dataProductSimpleAnnotationCsn.json");
            const document = ord(csn);

            expect(document.apiResources).toHaveLength(1);
            const dataProductApiResources = document.apiResources.filter(
                (resource) => resource.apiProtocol === "sap.dp:data-subscription-api:v1",
            );
            expect(dataProductApiResources).toHaveLength(1);
            expect(dataProductApiResources[0].resourceDefinitions).toHaveLength(2);
            expect(dataProductApiResources[0].resourceDefinitions[0].type).toEqual("sap-csn-interop-effective-v1");
            expect(dataProductApiResources[0].resourceDefinitions[1].type).toEqual("sap:ams-policy:v1");
            expect(dataProductApiResources[0].partOfPackage).toEqual(
                "sap.test.cdsrc.sample:package:capirebookshopordsample-api-internal:v1",
            );
            expect(dataProductApiResources[0].visibility).toEqual("internal");
            expect(dataProductApiResources[0].direction).toEqual("outbound");
        });

        test("Should not generate duplicate apiResources when the service is annotated with @data.product", () => {
            const csn = require("../__mocks__/dataProductSimpleAnnotationCsn.json");
            const document = ord(csn);
            expect(document.apiResources).toHaveLength(1);
        });

        test("Should create event resources for @data.product annotated services", () => {
            const csn = require("../__mocks__/dataProductSimpleAnnotationCsn.json");
            const document = ord(csn);

            expect(document.eventResources).toHaveLength(1);
            expect(document.eventResources[0].visibility).toEqual("internal");
        });
    });
});
