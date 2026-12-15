Pod::Spec.new do |s|
  s.name           = 'TcAead'
  s.version        = '1.0.0'
  s.summary        = 'AES-256-GCM and SHA-256 from the operating system, so large attachments are not processed in JavaScript.'
  s.description    = s.summary
  s.license        = 'UNLICENSED'
  s.author         = 'TimelyCapsule'
  s.homepage       = 'https://timelycapsule.com'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/timelycapsule/none.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
