// Uploads run in parallel. Only commits to the numbered list wait for earlier selections.
export class ReferenceUploads {
    reserved = 0;
    private pending = 0;
    private draft = 0;
    private tail = Promise.resolve();

    constructor(private readonly onPending: (count: number) => void) {}

    reset() {
        this.draft++;
        this.tail = Promise.resolve();
        this.reserved = this.pending = 0;
        this.onPending(0);
    }

    append<T>(uploads: Array<() => Promise<T>>, commit: (results: PromiseSettledResult<T>[]) => void) {
        return this.enqueue(uploads, uploads.length, commit);
    }

    replace<T>(upload: () => Promise<T>, commit: (result: PromiseSettledResult<T>) => void) {
        return this.enqueue([upload], 0, ([result]) => commit(result));
    }

    private enqueue<T>(uploads: Array<() => Promise<T>>, slots: number, commit: (results: PromiseSettledResult<T>[]) => void) {
        const draft = this.draft;
        this.reserved += slots;
        this.pending += uploads.length;
        this.onPending(this.pending);
        const results = Promise.allSettled(uploads.map(async (upload) => upload()));
        const done = Promise.all([this.tail, results]).then(([, batch]) => {
            if (draft !== this.draft) return;
            this.reserved -= slots;
            this.pending -= uploads.length;
            try {
                commit(batch);
            } finally {
                this.onPending(this.pending);
            }
        });
        this.tail = done.catch(() => {});
        return done;
    }
}
