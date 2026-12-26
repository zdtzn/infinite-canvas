// Only local validation or an explicit rejection from our own gateway may construct this error.
export class VideoNotSubmittedError extends Error {
    constructor(message: string) {
        super("任务未受理，未发往上游。" + message);
        this.name = "VideoNotSubmittedError";
    }
}
