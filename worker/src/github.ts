import type { Env } from "./env";

/** Thin GitHub REST client. Requires GITHUB_TOKEN (fine-grained, this repo only). */
export class GitHub {
  constructor(private env: Env) {}
  get configured() { return !!(this.env.GITHUB_TOKEN && this.env.GITHUB_REPO); }
  get repo() { return this.env.GITHUB_REPO!; }
  async api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.configured) throw new Error("GitHub is not configured (set GITHUB_TOKEN and GITHUB_REPO secrets on the worker)");
    const url = path.startsWith("http") ? path : `https://api.github.com/repos/${this.repo}${path}`;
    const r = await fetch(url, {
      ...init,
      headers: { authorization: `Bearer ${this.env.GITHUB_TOKEN}`, accept: "application/vnd.github+json", "user-agent": "kensei-ai-worker", "x-github-api-version": "2022-11-28", ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) },
    });
    if (r.status === 204) return null as T;
    const text = await r.text();
    if (!r.ok) throw new Error(`GitHub ${init.method ?? "GET"} ${path}: ${r.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : (null as T);
  }
  async defaultBranch(): Promise<string> { return (await this.api<any>("")).default_branch; }
  async headSha(branch: string): Promise<string> { return (await this.api<any>(`/git/ref/heads/${branch}`)).object.sha; }
  async tree(sha: string): Promise<{ path: string; type: string; size?: number; sha: string }[]> {
    return (await this.api<any>(`/git/trees/${sha}?recursive=1`)).tree;
  }
  async file(path: string, ref: string): Promise<string> {
    const j = await this.api<any>(`/contents/${encodeURIComponent(path).replace(/%2F/g, "/")}?ref=${ref}`);
    return decodeURIComponent(escape(atob(j.content.replace(/\n/g, ""))));
  }
  async createBranch(name: string, fromSha: string) { await this.api("/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${name}`, sha: fromSha }) }); }
  async createTag(name: string, sha: string) { await this.api("/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/tags/${name}`, sha }) }); }
  /** Commits a set of full-file writes (and optional deletions) on top of `branch` in one commit. */
  async commitFiles(branch: string, message: string, files: { path: string; content: string | null }[]): Promise<string> {
    const base = await this.headSha(branch);
    const baseTree = (await this.api<any>(`/git/commits/${base}`)).tree.sha;
    const tree = await this.api<any>("/git/trees", { method: "POST", body: JSON.stringify({
      base_tree: baseTree,
      tree: files.map((f) => f.content === null ? { path: f.path, mode: "100644", type: "blob", sha: null } : { path: f.path, mode: "100644", type: "blob", content: f.content }),
    }) });
    const commit = await this.api<any>("/git/commits", { method: "POST", body: JSON.stringify({ message, tree: tree.sha, parents: [base] }) });
    await this.api(`/git/refs/heads/${branch}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) });
    return commit.sha;
  }
  /** Commit whose tree equals an older commit's tree (a non-destructive rollback). */
  async commitTreeOf(branch: string, targetSha: string, message: string): Promise<string> {
    const base = await this.headSha(branch);
    const tree = (await this.api<any>(`/git/commits/${targetSha}`)).tree.sha;
    const commit = await this.api<any>("/git/commits", { method: "POST", body: JSON.stringify({ message, tree, parents: [base] }) });
    await this.api(`/git/refs/heads/${branch}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) });
    return commit.sha;
  }
  async openPR(head: string, base: string, title: string, body: string, draft = true) {
    return this.api<any>("/pulls", { method: "POST", body: JSON.stringify({ head, base, title, body, draft }) });
  }
  async pr(n: number) { return this.api<any>(`/pulls/${n}`); }
  async checks(sha: string) { return this.api<any>(`/commits/${sha}/check-runs?per_page=50`); }
  async readyForReview(nodeId: string) {
    await this.api("https://api.github.com/graphql", { method: "POST", body: JSON.stringify({ query: "mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){clientMutationId}}", variables: { id: nodeId } }) });
  }
  async merge(n: number, title: string) { return this.api<any>(`/pulls/${n}/merge`, { method: "PUT", body: JSON.stringify({ merge_method: "squash", commit_title: title }) }); }
  async runs(params = "per_page=10") { return (await this.api<any>(`/actions/runs?${params}`)).workflow_runs; }
  async dispatch(workflow: string, ref: string) { await this.api(`/actions/workflows/${workflow}/dispatches`, { method: "POST", body: JSON.stringify({ ref }) }); }
  async commits(n = 10) { return this.api<any[]>(`/commits?per_page=${n}`); }
  async tags(n = 20) { return this.api<any[]>(`/tags?per_page=${n}`); }
}
