import type { LLMSchema, SecurityRuleSchema } from "@src/shared/config/schema";
import type { z } from "zod";

/** Documentation audiences that can be targeted for updates. */
export type DocAudience = "user" | "implementor" | "developer";

/** Shared fields for all documentation platforms. */
export interface BaseDocument {
  /** The target audience for the documentation. */
  audience: DocAudience;
  /** Whether the document is enabled for updates. */
  enabled?: boolean;
  /** The purpose of the document. */
  purpose: string;
}

/** Shared interface for platforms using centralized GitHub documentation. */
export interface GitHubSyncDocument extends BaseDocument {
  /** The branch to sync from. */
  branch: string;
  /** The path to the document in the repository. */
  path: string;
  /** The repository to sync from, in `owner/repo` format. */
  repo: string;
}

/** GitBook page configuration. */
export interface GitBookDocument extends GitHubSyncDocument {
  /** The documentation platform. */
  platform: "gitbook";
}

/** ReadMe page configuration. */
export interface ReadMeDocument extends GitHubSyncDocument {
  /** The documentation platform. */
  platform: "readme";
}

/** Confluence page configuration. */
export interface ConfluenceDocument extends BaseDocument {
  /**
   * The ID of a specific Confluence page to update.
   * Mutually exclusive with `spaceKey`.
   */
  pageId?: string;
  /** The documentation platform. */
  platform: "confluence";
  /**
   * The key of a Confluence space whose pages are listed for the LLM to select from.
   * Analogous to a GitHub directory path. Mutually exclusive with `pageId`.
   */
  spaceKey?: string;
}

/** Supported documentation targets. */
export type DocumentConfig =
  GitBookDocument | ReadMeDocument | ConfluenceDocument;

/** Files included or excluded from review. */
export interface ReviewFilesConfig {
  /** A list of glob patterns to exclude from reviews. */
  exclude?: string[];
  /** A list of glob patterns to include in reviews. */
  include?: string[];
}

/** A custom security rule as written in the config file. */
export type SecurityRuleConfig = z.infer<typeof SecurityRuleSchema>;

/** LLM provider and model selection. */
export type LLMConfig = z.infer<typeof LLMSchema>;

export type LLMProviderName = NonNullable<LLMConfig["provider"]>;

/** Security review configuration. */
export interface ReviewSecurityConfig {
  /** Dependency manifests scanned for known vulnerabilities. */
  dependencyFiles?: string[];
  /** Custom security detection rules. */
  rules?: SecurityRuleConfig[];
}

/** Pull request review configuration. */
export interface ReviewConfig {
  /** Configuration for files to include or exclude from review. */
  files?: ReviewFilesConfig;
  /** LLM model. Kept for older configs; prefer `llm.model`. */
  model?: string;
  /** Configuration for security reviews. */
  security?: ReviewSecurityConfig;
}

/** Documentation update configuration. */
export interface DocumentationConfig {
  /** A list of document configurations. */
  documents: DocumentConfig[];
  /** Whether documentation updates are enabled. */
  enabled?: boolean;
}

/** Root of `.mifoshawk.yml`. */
export interface Config {
  /** Configuration for documentation updates. */
  documentation?: DocumentationConfig;
  /** LLM provider and model. */
  llm?: LLMConfig;
  /** Configuration for pull request reviews. */
  review?: ReviewConfig;
}

/** Credentials supplied through GitHub Action inputs. */
export interface PlatformCredentials {
  /** Confluence API credentials. */
  confluence?: {
    /** The Confluence API token. */
    apiToken: string;
    /** The base URL of the Confluence instance. */
    baseUrl: string;
    /** The username for Confluence authentication. */
    username: string;
  };
  /** GitHub token for accessing documentation repositories. */
  docsGithubToken?: string;
}
