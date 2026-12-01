package com.perceptleap.android.composeprobe.data

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters

/** Retries only revisions already recorded in the authenticated account's durable draft store. */
class DraftSyncWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result {
        val origin = inputData.getString("origin") ?: return Result.failure()
        val scope = inputData.getString("scope") ?: return Result.failure()
        val repository = V1Repository.get(applicationContext, origin, inputData.getBoolean("loopback", false))
        return try {
            if (repository.resumeWork(scope)) Result.retry() else Result.success()
        } catch (failure: ApiException) {
            if (failure.code == "NETWORK" || failure.status == 429 || failure.status >= 500) Result.retry()
            else Result.failure()
        }
    }
}
