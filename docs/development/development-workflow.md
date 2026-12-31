# Development workflow

1. Read the owning subsystem documentation and inspect nearby interfaces/tests before changing a contract.
2. Keep one change focused; preserve existing workspace boundaries and configuration.
3. Validate untrusted inputs with existing Zod schemas or a carefully scoped schema update.
4. Add deterministic tests for expected behavior and failure/cancellation paths.
5. Update architecture diagrams, configuration docs, and limitations when the implementation changes.
6. Run the repository checks:

   ```bash
   npm run typecheck
   npm test
   npm run build
   ```

7. Review `git diff` for generated artifacts, databases, secrets, and unrelated edits before opening a pull request.

See [contributor guidance](../../CONTRIBUTING.md) for PR expectations. The current workspace is not initialized as a Git repository, so source-control commands apply after the owner initializes or provides a clone.
