"""Run one verified Level Sequence through the editor's in-process MRQ."""
import json
import os
import traceback
import unreal

JOB = None
RESULT = None


def finish(ok, error=None):
    with open(RESULT, "w", encoding="utf-8") as handle:
        json.dump({"ok": ok, "error": error}, handle)
    unreal.SystemLibrary.quit_editor()


def on_finished(executor, success):
    finish(bool(success), None if success else "Movie Render Queue did not finish")


def on_error(executor, pipeline, fatal, error):
    unreal.log_warning("McCluster Movie Render Queue: %s" % error)


def main():
    global JOB, RESULT
    with open(os.environ["MCC_UNREAL_RENDER"], encoding="utf-8") as handle:
        JOB = json.load(handle)
    RESULT = JOB["result"]
    level, sequence = JOB["map"], JOB["sequence"]
    editor = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    if not editor.load_level(level):
        raise RuntimeError("Could not load generated level")
    subsystem = unreal.get_editor_subsystem(unreal.MoviePipelineQueueSubsystem)
    queue = subsystem.get_queue()
    queue.delete_all_jobs()
    job = queue.allocate_new_job(unreal.MoviePipelineExecutorJob)
    job.set_editor_property("job_name", JOB["shot_id"])
    job.set_editor_property("sequence", unreal.SoftObjectPath(sequence))
    job.set_editor_property("map", unreal.SoftObjectPath(level + "." + level.rsplit("/", 1)[-1]))
    config = job.get_configuration()
    out = config.find_or_add_setting_by_class(unreal.MoviePipelineOutputSetting)
    out.set_editor_property("output_directory", unreal.DirectoryPath(JOB["frames_dir"].replace("\\", "/")))
    out.set_editor_property("file_name_format", JOB["shot_id"] + ".{frame_number}")
    out.set_editor_property("output_resolution", unreal.IntPoint(JOB["width"], JOB["height"]))
    out.set_editor_property("use_custom_frame_rate", True)
    out.set_editor_property("output_frame_rate", unreal.FrameRate(JOB["fps"], 1))
    out.set_editor_property("zero_pad_frame_numbers", 4)
    config.find_or_add_setting_by_class(unreal.MoviePipelineDeferredPassBase)
    config.find_or_add_setting_by_class(unreal.MoviePipelineImageSequenceOutput_PNG)
    aa = config.find_or_add_setting_by_class(unreal.MoviePipelineAntiAliasingSetting)
    aa.set_editor_property("spatial_sample_count", 1)
    aa.set_editor_property("temporal_sample_count", 1)
    executor = unreal.MoviePipelinePIEExecutor()
    executor.on_executor_finished_delegate.add_callable(on_finished)
    executor.on_executor_errored_delegate.add_callable(on_error)
    # The queue is asynchronous; retain the Python delegates until the editor exits.
    unreal._mccluster_mrq_callbacks = (executor, on_finished, on_error)
    subsystem.render_queue_with_executor_instance(executor)


try:
    main()
except Exception as error:
    unreal.log_error(traceback.format_exc())
    if RESULT:
        finish(False, str(error))
    else:
        unreal.SystemLibrary.quit_editor()

