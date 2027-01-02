'use strict';
angular.module('LUP').controller('GDOUploadCtrl', function($scope, $timeout, $translate, ErrorSrvc) {
	var attempt = null, timer;
	var chunkSize = 1048576;
	function identifier() {
		if (!window.crypto || !window.crypto.getRandomValues) return '';
		var bytes = window.crypto.getRandomValues(new Uint8Array(16));
		return Array.from(bytes, function(value) { return ('0' + value.toString(16)).slice(-2); }).join('');
	}

	$scope.photoOptions = function(field) {
		return {
			target: $scope.photoTarget(field), generateUniqueIdentifier: identifier,
			chunkSize: chunkSize, forceChunkSize: true, simultaneousUploads: 1,
			testChunks: false, maxChunkRetries: 0, withCredentials: true,
			singleFile: true, fileParameterName: field, query: {flowField:field}
		};
	};

	function close(job) {
		if (attempt !== job) return;
		$timeout.cancel(timer);
		timer = attempt = null;
		$scope.uploading = false;
		job.flow.removeFile(job.file);
	}
	function fail(job) {
		if (job !== attempt) return;
		close(job);
		if (job.intent.current()) ErrorSrvc.showError($translate.instant('PHOTO_UPLOAD_UNCONFIRMED'));
	}
	function watchdog(job) {
		$timeout.cancel(timer);
		timer = $timeout(function() { fail(job); }, 45000);
	}
	$scope.acceptPhoto = function(file, flow) {
		// fileAdded runs before Flow replaces a single-file queue. Reject early
		// so a second tap cannot discard a pending upload.
		if (attempt || $scope.$$destroyed) return false;
		var error, blob = file.file;
		if (!blob || !blob.size || blob.size > 10 * chunkSize) error = 'ERR_UPLOAD_SIZE';
		else if (blob.type && !/^image\/(?:jpeg|png|gif|webp)$/i.test(blob.type)) error = 'ERR_UPLOAD_TYPE';
		else if (!/^[0-9a-f]{32}$/.test(file.uniqueIdentifier)) error = 'PHOTO_UPLOAD_UNCONFIRMED';
		if (error) {
			ErrorSrvc.showError($translate.instant(error));
			return false;
		}
		var field = flow.opts.fileParameterName;
		var intent = $scope.photoIntent(field);
		if (!intent || !intent.current()) return false;
		flow.opts.target = intent.target;
		attempt = {file:file, flow:flow, intent:intent, sent:false};
		$scope.uploading = true;
		return true;
	};
	$scope.onFlowSubmitted = function(flow, files) {
		var job = attempt;
		if (!job || job.started || job.flow !== flow || files.length !== 1 || files[0] !== job.file) return;
		if (!job.intent.current()) return close(job);
		job.started = true;
		watchdog(job);
		try { flow.upload(); } catch (_) { fail(job); }
	};
	$scope.onFlowError = function(file) {
		if (attempt && attempt.file === file && !attempt.sent) fail(attempt);
	};
	$scope.onFlowProgress = function(file) {
		if (!attempt || attempt.sent || attempt.file !== file) return;
		if (!attempt.intent.current()) return close(attempt);
		watchdog(attempt);
	};
	$scope.onFlowSuccess = function(file, message) {
		var job = attempt;
		if (!job || job.file !== file || !job.started || job.sent) return;
		if (!job.intent.current()) return close(job);
		try {
			var receipt = JSON.parse(message);
			if (receipt && receipt.data && !receipt.error) receipt = receipt.data;
			if (!receipt || receipt.error || receipt.received !== file.uniqueIdentifier ||
				receipt.chunk !== Math.ceil(file.size / chunkSize) || receipt.ready !== true) return fail(job);
			job.sent = true;
			$timeout.cancel(timer);
			job.intent.finish(receipt.received).then(function() { close(job); }, function() { fail(job); });
		} catch (_) { fail(job); }
	};
	$scope.$on('$destroy', function() { if (attempt) close(attempt); });
});
