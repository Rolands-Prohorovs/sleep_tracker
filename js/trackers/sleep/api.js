// Database access for the sleep tracker (table: public.sleep_entries).

const TABLE = 'sleep_entries';
const COLS = 'id, wake_date, bed_at, wake_at, duration_min, note, created_at, updated_at';
const PAGE = 1000; // Supabase returns at most 1000 rows per request

function friendly(error) {
  if (!error) return null;
  if (error.code === '23505') return new Error('There is already an entry for that date.');
  if (error.code === '23514') return new Error('Those times are not valid (wake-up must be after bedtime, max 24 h).');
  if (/Failed to fetch|NetworkError|Load failed/i.test(error.message)) {
    return new Error("Can't reach the database. Check your connection.");
  }
  return new Error(error.message || 'Something went wrong.');
}

export function createSleepApi(supabase) {
  return {
    /** All entries, newest first. */
    async listAll() {
      const all = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from(TABLE).select(COLS)
          .order('wake_date', { ascending: false })
          .range(from, from + PAGE - 1);
        if (error) throw friendly(error);
        all.push(...data);
        if (data.length < PAGE) return all;
      }
    },

    async insert({ wake_date, bed_at, wake_at, note }) {
      const { data, error } = await supabase
        .from(TABLE).insert({ wake_date, bed_at, wake_at, note }).select(COLS).single();
      if (error) throw friendly(error);
      return data;
    },

    async update(id, { wake_date, bed_at, wake_at, note }) {
      const { data, error } = await supabase
        .from(TABLE).update({ wake_date, bed_at, wake_at, note }).eq('id', id).select(COLS).single();
      if (error) throw friendly(error);
      return data;
    },

    async remove(id) {
      const { error } = await supabase.from(TABLE).delete().eq('id', id);
      if (error) throw friendly(error);
    },
  };
}
