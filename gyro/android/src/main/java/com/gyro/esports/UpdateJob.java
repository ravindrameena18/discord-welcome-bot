package com.gyro.esports;

import android.app.job.JobParameters;
import android.app.job.JobService;

public final class UpdateJob extends JobService {
    private JobParameters active;

    @Override
    public boolean onStartJob(JobParameters params) {
        active = params;
        Updates.run(this, (version, ready, failed) -> new android.os.Handler(getMainLooper()).post(() -> {
            if (active != params) return;
            active = null;
            jobFinished(params, false);
        }));
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        active = null;
        return true;
    }
}
