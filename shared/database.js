// A row holds one application's document for the current authenticated user.
export function documentStore(client, userId, appId) {
  const withTimeout = (query) => query.abortSignal(AbortSignal.timeout(12000));
  const table = () => client.from("app_documents");
  const scoped = (query) => query.eq("user_id", userId).eq("app_id", appId);
  const fields = "version, data";

  return {
    async read() {
      const { data, error } = await withTimeout(
        scoped(table().select(fields)).maybeSingle(),
      );
      if (error) throw error;
      return data;
    },

    async write(expected, version, data) {
      // The version comparison and update occur in one database statement.
      const query =
        expected === null
          ? table()
              .insert({ user_id: userId, app_id: appId, version, data })
              .select("version")
              .single()
          : scoped(table().update({ version, data }).eq("version", expected))
              .select("version")
              .maybeSingle();

      const result = await withTimeout(query);
      if (expected === null && result.error?.code === "23505") return false;
      if (result.error) throw result.error;
      return Boolean(result.data);
    },
  };
}
