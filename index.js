import fs from "fs";
import { getSchema } from "@mrleebo/prisma-ast";
import yaml from "js-yaml";

// Load Prisma schema
const schemaContent = fs.readFileSync("./schema.prisma", "utf-8");
const ast = getSchema(schemaContent);

// Helper: Extract docs (triple-slash comments)
// --- Step 1: Preprocess docs ---
function attachDocs(schemaText) {
  const lines = schemaText.split("\n");
  const docsMap = {};
  let pendingDocs = [];

  lines.forEach((line, index) => {
    const docMatch = line.match(/^\s*\/\/\s?(.*)/); // <-- match regular "//"
    if (docMatch) {
      pendingDocs.push(docMatch[1]);
    } else if (pendingDocs.length > 0) {
      docsMap[index] = pendingDocs.join("\n");
      pendingDocs = [];
    }
  });

  return docsMap;
}

const docsMap = attachDocs(schemaContent);

// --- Step 2: Parse AST ---
function extractDocs(node) {
  if (!node?.location?.start?.line) return undefined;
  return docsMap[node.location.start.line - 1] || undefined;
}


// Extract models and enums
const models = ast.list.filter((node) => node.type === "model");
const enums = ast.list.filter((node) => node.type === "enum");

// Generate schemas
const components = { schemas: {} };

// Add enums to components
enums.forEach((e) => {
  components.schemas[e.name] = {
    type: "string",
    enum: e.enumerators.map((en) => en.name),
    description: extractDocs(e),
  };
});

// Convert Prisma type → OpenAPI type
function mapType(type) {
  const mapping = {
    String: { type: "string" },
    Int: { type: "integer" },
    Float: { type: "number", format: "float" },
    Decimal: { type: "number", format: "decimal" },
    Boolean: { type: "boolean" },
    DateTime: { type: "string", format: "date-time" },
  };
  // return mapping[type] || { $ref: `#/components/schemas/${type}` };
  if (mapping[type]) return mapping[type];
  if (components.schemas[type]) return { $ref: `#/components/schemas/${type}` };
  return { type: "object" }; // fallback

}

models.forEach((model) => {
  const schema = { type: "object", properties: {} };

  model.properties.forEach((field) => {
    if (field.fieldType) {
      // schema.properties[field.name] = mapType(field.fieldType);
      const fieldSchema = mapType(field.fieldType);

      if (field.array) {
        schema.properties[field.name] = {
          type: "array",
          items: fieldSchema,
          description: extractDocs(field),
        };
      } else {
        schema.properties[field.name] = {
          ...fieldSchema,
          description: extractDocs(field),
        };
        if (field.optional) {
          schema.properties[field.name].nullable = true;
        }
      }
    }
  });

  components.schemas[model.name] = schema;
});

// Generate paths
const paths = {};

models.forEach((model) => {
  const lower = model.name.toLowerCase();
  paths[`/${lower}s`] = {
    get: {
      summary: `List all ${model.name}s`,
      responses: {
        "200": {
          description: `List of ${model.name}s`,
          content: {
            "application/json": {
              schema: {
                type: "array",
                items: { $ref: `#/components/schemas/${model.name}` },
              },
            },
          },
        },
      },
    },
    post: {
      summary: `Create a new ${model.name}`,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: { $ref: `#/components/schemas/${model.name}` } },
        },
      },
      responses: {
        "201": {
          description: `${model.name} created`,
          content: {
            "application/json": { schema: { $ref: `#/components/schemas/${model.name}` } },
          },
        },
      },
    },
  };

  paths[`/${lower}s/{id}`] = {
    get: {
      summary: `Get ${model.name} by ID`,
      parameters: [
        { name: "id", in: "path", required: true, schema: { type: "string" } },
      ],
      responses: {
        "200": {
          description: `${model.name} details`,
          content: {
            "application/json": { schema: { $ref: `#/components/schemas/${model.name}` } },
          },
        },
      },
    },
    patch: {
      summary: `Update ${model.name} by ID`,
      parameters: [
        { name: "id", in: "path", required: true, schema: { type: "string" } },
      ],
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: { $ref: `#/components/schemas/${model.name}` } },
        },
      },
      responses: {
        "200": {
          description: `${model.name} updated`,
          content: {
            "application/json": { schema: { $ref: `#/components/schemas/${model.name}` } },
          },
        },
      },
    },
    delete: {
      summary: `Delete ${model.name} by ID`,
      parameters: [
        { name: "id", in: "path", required: true, schema: { type: "string" } },
      ],
      responses: { "204": { description: `${model.name} deleted` } },
    },
  };
});

// Final OpenAPI object
const openapi = {
  openapi: "3.0.3",
  info: {
    title: "Generated API",
    version: "1.0.0",
    description: "OpenAPI spec generated from Prisma schema",
  },
  paths,
  components,
};

// Write JSON
fs.writeFileSync("./openapi.generated.json", JSON.stringify(openapi, null, 2));

// Write YAML
fs.writeFileSync("./openapi.generated.yaml", yaml.dump(openapi));

console.log("✅ OpenAPI spec generated in both JSON and YAML formats");

