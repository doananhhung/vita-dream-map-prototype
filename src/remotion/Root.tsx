import React from 'react';
import { Composition } from 'remotion';
import defaultSpec from '../specs/spec-v1-vi.json';
import { ShotSpec } from '../specs/types';
import { VnDataNetworkScene } from './VnDataNetworkScene';

export const RemotionRoot: React.FC = () => {
  const typedDefault = defaultSpec as unknown as ShotSpec;
  return (
    <Composition
      id="VnDataNetwork"
      component={VnDataNetworkScene}
      durationInFrames={typedDefault.durationSec * typedDefault.fps}
      fps={typedDefault.fps}
      width={typedDefault.width}
      height={typedDefault.height}
      defaultProps={{ spec: typedDefault }}
      calculateMetadata={({ props }) => ({
        durationInFrames: Math.round(props.spec.durationSec * props.spec.fps),
        fps: props.spec.fps,
        width: props.spec.width,
        height: props.spec.height,
      })}
    />
  );
};
